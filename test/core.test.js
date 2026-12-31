const test = require('node:test');
const assert = require('node:assert');
require('../core.js');
const { parseShipping, parseMoney, stateOf, pending, overLimit, parseMax, isBadMax, compareCards, progress, label, isFresh, itemId } = globalThis.VPF;

// Same shape as the real price address (31 Dec 2026).
const aud = (amount) => ({ amount, currency_code: 'AUD' });
const reply = (original, final, choice = true) => ({ services: { pickup_only: false,
  buyer_protection: { final_price: aud('2.99') },
  shipping: { original_price: aud(original), final_price: aud(final), pickup_only: false,
    pricing_rule: { additional_info: { multiple_shipping_options_available: choice } } } } });
const priced = (price, standard = false) => ({ kind: 'price', price, standard });

test('reads a normal price', () => assert.deepEqual(parseShipping(reply('11.5', '11.5')), priced(11.5)));
test('uses a genuine discount', () => assert.deepEqual(parseShipping(reply('11.5', '4')), priced(4)));
test('$0 with a choice of delivery keeps the usual price too', () =>
  assert.deepEqual(parseShipping(reply('5.65', '0')), priced(5.65, true)));
test('$0 with no choice of delivery is free, but only if Vinted says so', () => {
  assert.deepEqual(parseShipping(reply('5.65', '0', false)), { kind: 'free' });
  assert.deepEqual(parseShipping(reply('5.65', '0', undefined)), priced(5.65, true));
  assert.equal(parseShipping(reply('0', '0')), null);
});
test('pick-up only', () => {
  assert.deepEqual(parseShipping({ services: { pickup_only: true, shipping: null } }), { kind: 'pickup' });
});
test('anything unexpected is unknown, never a guess', () => {
  const pounds = reply('5', '5');
  pounds.services.shipping.final_price.currency_code = 'GBP';
  for (const odd of [null, undefined, '', [], {}, { services: null }, { services: { shipping: null } },
    { services: { shipping: {} } }, reply('5', ''), reply('5', null), reply('5', '1e3'), reply('5', '-1'), pounds]) {
    assert.equal(parseShipping(odd), null, JSON.stringify(odd));
  }
});

test('money is read strictly', () => {
  assert.equal(parseMoney('$6.25'), 6.25);
  assert.equal(parseMoney(' $1,234.50 '), 1234.5);
  assert.equal(parseMoney('$12'), 12);
  for (const bad of ['', '6.25', '$', '$6.25 incl.', 'A$6.25', '$1,23.00', '-$1.00', '$6.255', null, undefined]) {
    assert.equal(parseMoney(bad), null, String(bad));
  }
});
test('labels and totals', () => {
  assert.equal(label(priced(11.5), 9.1), 'Shipping $11.50\n$20.60 total');
  assert.equal(label(priced(5.65, true), 6.25), 'Shipping from $0.00\nusually $5.65');
  assert.equal(label({ kind: 'free' }, 6.25), 'Free shipping');
  assert.equal(label(priced(0.1), 0.2), 'Shipping $0.10\n$0.30 total');
  assert.equal(label(priced(5), undefined), 'Shipping $5.00');
  assert.equal(label(priced(5), null), 'Shipping $5.00');
  assert.equal(label({ kind: 'pickup' }, 6.25), 'Pick-up only');
  assert.equal(label(null, 6.25), 'Shipping unknown');
  assert.equal(pending(false), 'Checking shipping…');
  assert.equal(pending(true), 'Shipping not checked');
  assert.equal(pending(false, true), 'Shipping not checked\nPaused: see Shipping filter');
});
test('amounts of $1,000 or more have a comma', () => {
  assert.equal(label(priced(1240.5), 1000), 'Shipping $1,240.50\n$2,240.50 total');
  assert.equal(label(priced(1005, true), 1999.99), 'Shipping from $0.00\nusually $1,005.00');
  assert.equal(label(priced(999.99), null), 'Shipping $999.99');
  assert.equal(parseMoney('$2,240.50'), 2240.5);
});
test('states', () => {
  assert.deepEqual([priced(1), { kind: 'free' }, { kind: 'pickup' }, null, undefined].map(stateOf),
    ['price', 'free', 'pickup', 'unknown', 'unknown']);
});
test('dimming', () => {
  assert.equal(overLimit(priced(10), { max: 10 }), false);
  assert.equal(overLimit(priced(10.01), { max: 10 }), true);
  assert.equal(overLimit(priced(99), { max: null }), false);
  assert.equal(overLimit(priced(1), { max: 10, freeOnly: true }), true);
  assert.equal(overLimit(priced(6.79, true), { max: 5 }), true);
  assert.equal(overLimit(priced(5.09, true), { max: 5 }), true);
  assert.equal(overLimit(priced(5.09, true), { max: 5.09 }), false);
  assert.equal(overLimit(priced(99, true), { max: null }), false);
  assert.equal(overLimit(priced(5.09, true), { max: 5, freeOnly: true }), true);
  assert.equal(overLimit(priced(99, true), { max: 5, zeroIsFree: true }), false);
  assert.equal(overLimit(priced(99, true), { max: 5, freeOnly: true, zeroIsFree: true }), false);
  assert.equal(overLimit(priced(6), { max: 5, zeroIsFree: true }), true);
  assert.equal(overLimit({ kind: 'free' }, { max: 0, freeOnly: true }), false);
  assert.equal(overLimit({ kind: 'pickup' }, { max: 0, freeOnly: true }), false);
  assert.equal(overLimit(null, { max: 0, freeOnly: true }), false);
});
test('small helpers', () => {
  assert.equal(parseMax(''), null);
  assert.equal(parseMax('0'), 0);
  assert.equal(parseMax('-1'), null);
  assert.equal(itemId('https://www.vinted.com.au/items/123-abc?x=1'), '123');
});
test('saved prices: 24 h, but 1 h for "from $0.00" prices', () => {
  const H = 3600000;
  assert.equal(isFresh({ t: 0, info: priced(1) }, 24 * H - 1), true);
  assert.equal(isFresh({ t: 0, info: priced(1) }, 24 * H), false);
  assert.equal(isFresh({ t: 0, info: priced(1, true) }, H - 1), true);
  assert.equal(isFresh({ t: 0, info: priced(1, true) }, H), false);
  assert.equal(isFresh({ t: 0, info: { kind: 'free' } }, H), false);
  assert.equal(isFresh({ t: 10, info: priced(1) }, 0), false);
  assert.equal(isFresh(undefined, 0), false);
});
test('bad limits are flagged, empty is not', () => {
  for (const v of ['-5', '-0.5', 'abc']) assert.equal(isBadMax(v), true, v);
  for (const v of ['', '  ', '0', '7.5']) assert.equal(isBadMax(v), false, v);
});
test('lookup order: visible label, then visible area, then reading order', () => {
  const c = (name, clear, area, top, left) => ({ name, clear, area, top, left });
  const order = [
    c('sliver under header', false, 16000, -250, 0),
    c('mostly showing, label hidden', false, 50000, -20, 0),
    c('row 2, right', true, 60000, 400, 220),
    c('bottom peek', true, 8000, 700, 0),
    c('row 2, left', true, 60001, 400, 0),
    c('row 1', true, 60000, 80, 440),
  ].sort(compareCards).map((x) => x.name);
  assert.deepEqual(order, ['row 1', 'row 2, left', 'row 2, right', 'bottom peek',
    'mostly showing, label hidden', 'sliver under header']);
});
test('progress message', () => {
  assert.equal(progress({ total: 8, toGo: 3, dimmed: 1 }), 'Checking · 3 to go');
  assert.equal(progress({ total: 8, toGo: 3, dimmed: 1, resting: true }), 'Waiting up to a minute · 3 to go');
  assert.equal(progress({ total: 8, toGo: 0, dimmed: 2 }), 'All checked · 2 dimmed on screen');
  assert.equal(progress({ total: 0, toGo: 0, dimmed: 0 }), 'No items on screen');
});
