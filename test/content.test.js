// Runs the real core.js and content.js against a small pretend page, lookup and
// bar, to guard which cards get looked up, labelled and dimmed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const scripts = ['core.js', 'content.js'].map((f) =>
  new vm.Script(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), { filename: f }));
const ORIGIN = 'https://www.vinted.com.au';
const flush = () => new Promise(setImmediate);
const price = (n) => ({ kind: 'price', price: n, standard: false });

function element(attrs = {}) {
  const map = new Map(Object.entries(attrs));
  return {
    getAttribute: (n) => map.get(n) ?? null,
    hasAttribute: (n) => map.has(n),
    setAttribute: (n, v) => map.set(n, String(v)),
    removeAttribute: (n) => map.delete(n),
  };
}

// A card 200 x 300. `covered` = its top is under a sticky header. `spot` is
// Vinted's "incl." price block, where the shipping text goes.
function card(id, { top = 200, left = 0, incl = '$6.25', covered = false, href, breakdown = true } = {}) {
  const link = element({ href: href ?? `/items/${id}-thing` });
  Object.defineProperty(link, 'href', { get: () => new URL(link.getAttribute('href'), ORIGIN).href });
  const c = element();
  Object.assign(c, {
    link, covered, top, left, isConnected: true, spot: breakdown ? element() : null,
    getBoundingClientRect: () => ({ top: c.top, left: c.left, bottom: c.top + 300, right: c.left + 200 }),
    querySelector: (s) => {
      if (s.startsWith('a[')) return link.getAttribute('href').includes('/items/') ? link : null;
      if (s.includes('--breakdown')) return c.spot;
      return incl === null ? null : { textContent: incl };
    },
    contains: (el) => el === c,
  });
  return c;
}

// Loads the page with these cards. `known` maps id -> shipping info (or null).
async function load(cards, { known = {}, skipped = [], checking = [], stopReason = '', settings = {},
  pathname = '/catalog', viewer = 'out' } = {}) {
  const t = { bar: null, dead: false, stopReason, placed: 0, viewer, viewers: [], timers: [], wakes: 0, resting: false, settings: null };
  const state = { enabled: true, max: 10, freeOnly: false, ...settings };
  const info = new Map(Object.entries(known));
  let inView;
  t.info = info;

  const context = vm.createContext({
    URL, clearTimeout,
    setTimeout: (f, ms) => (ms === 1000 ? t.timers.push(f) : setTimeout(f, ms)),
    innerWidth: 1000, innerHeight: 800,
    location: { pathname },
    document: {
      body: {},
      querySelectorAll: () => cards,
      querySelector: (s) => (s.includes('login-button') ? t.viewer === 'out' : t.viewer !== null),
      elementFromPoint: (x, y) => (y < 0 || y >= 800 ? null : cards.find((c) => !c.covered &&
        x >= c.left && x < c.left + 200 && y >= c.top && y < c.top + 300) ?? null),
      addEventListener() {},
      removeEventListener() {},
    },
    IntersectionObserver: class {
      constructor(callback) { inView = callback; }
      observe() {}
      disconnect() {}
    },
    MutationObserver: class {
      constructor(callback) { t.mutate = callback; }
      observe() {}
      disconnect() {}
    },
    VPFLookup: {
      create({ pick, onChange }) {
        Object.assign(t, { pick, change: onChange });
        return {
          async start(who) { t.viewers.push(who); },
          setViewer: (who) => t.viewers.push(who),
          wake() { t.wakes++; }, retry() {},
          get resting() { return t.resting; },
          setSettings: (next) => Object.assign(state, next),
          has: (id) => info.has(id),
          get: (id) => info.get(id) ?? null,
          skip: (id) => skipped.includes(id),
          get settings() { return { ...state }; },
          checking: (id) => checking.includes(id),
          get stopReason() { return t.stopReason; },
          get dead() { return t.dead; },
        };
      },
    },
    VPFBar: {
      create: ({ onSettings }) => {
        t.settings = onSettings;
        return { place: () => { t.placed++; }, update: (u) => { t.bar = u; },
          destroy: () => { t.destroyed = true; } };
      },
    },
  });
  for (const script of scripts) script.runInContext(context);
  await flush();

  // What the observer would report: every card that overlaps the window.
  t.see = (list = cards.filter((c) => c.top < 800 && c.top + 300 > 0)) =>
    inView(list.map((target) => ({ target, isIntersecting: true })));
  return t;
}

const labelOf = (c) => c.spot?.getAttribute('data-vpf-label') ?? null;
const stateOf = (c) => c.spot?.getAttribute('data-vpf-state') ?? null;
const dimmed = (c) => c.hasAttribute('data-vpf-dim');

test('picks the whole page: on screen first, then below, then above', async () => {
  const cards = [card('above', { top: -900 }), card('1', { top: 1500 }), card('2', { top: 900 }),
    card('3', { top: 600 }), card('4', { covered: true }), card('5', { left: 200 })];
  cards[0].link.setAttribute('href', '/items/9-hat');
  const t = await load(cards);
  assert.deepEqual(JSON.parse(JSON.stringify(t.pick())), [
    { id: '5', visible: true }, { id: '3', visible: true }, { id: '4', visible: true },
    { id: '2', visible: false }, { id: '1', visible: false }, { id: '9', visible: false }]);
});

test('a card touching the edge counts as on screen, as the observer reports it only once', async () => {
  const cards = [card('1'), card('2', { top: 800 })];
  const t = await load(cards);
  const before = t.wakes;
  t.see(cards);
  assert.ok(t.wakes > before);
  assert.deepEqual([...t.pick()].map((p) => p.visible), [true, true]);
});

test('notices a login on the page, once it has lasted a moment', async () => {
  const cards = [card('1')];
  const t = await load(cards);
  const mutate = () => t.mutate([{ target: { closest: () => true } }]);
  const later = () => t.timers.splice(0).forEach((f) => f());
  mutate();
  assert.deepEqual([t.viewers, t.timers.length], [['out'], 0]);
  t.viewer = 'in';             // the header is only being rebuilt
  mutate();
  t.viewer = 'out';
  later();
  assert.deepEqual(t.viewers, ['out']);
  t.viewer = 'in';
  mutate();
  mutate();
  later();
  mutate();
  later();
  assert.deepEqual(t.viewers, ['out', 'in']);
  t.viewer = null;             // no header at all says nothing
  mutate();
  assert.equal(t.timers.length, 0);
});

test('cards waiting for the limit say so', async () => {
  const cards = [card('1'), card('2', { left: 200 }), card('3', { left: 400 })];
  const t = await load(cards, { known: { 1: price(5) }, checking: ['2'] });
  t.resting = true;
  t.see();
  assert.deepStrictEqual(cards.map(labelOf), ['Shipping $5.00\n$11.25 total', 'Checking shipping…',
    'Waiting to check shipping\nUp to a minute']);
  assert.strictEqual(t.bar.counts.resting, true);
});

test('never picks a known or skipped card, or one with no item link', async () => {
  const cards = [card('1'), card('2', { left: 200 }), card('3', { left: 400, href: '/member/3' }), card('4', { left: 600 })];
  const t = await load(cards, { known: { 1: price(5) }, skipped: ['2'] });
  assert.deepEqual([...t.pick()].map((p) => p.id), ['4']);
});

test('unknown and pick-up-only cards are never dimmed', async () => {
  const cards = [card('1'), card('2', { left: 200 }), card('3', { left: 400 })];
  const t = await load(cards, {
    known: { 1: null, 2: { kind: 'pickup' }, 3: price(50) },
    settings: { max: 0, freeOnly: true },
  });
  t.see();
  assert.deepStrictEqual(cards.map(dimmed), [false, false, true]);
  assert.strictEqual(t.bar.counts.dimmed, 1);
});

test("the total uses the card's own incl. price, or is left out", async () => {
  const cards = [card('1', { incl: '$6.25' }), card('2', { left: 200, incl: '$20.00' }),
    card('3', { left: 400, incl: null }), card('4', { left: 600, incl: 'A$6' })];
  const t = await load(cards, { known: { 1: price(5), 2: price(5), 3: price(5), 4: price(5) } });
  t.see();
  assert.deepStrictEqual(cards.map(labelOf), ['Shipping $5.00\n$11.25 total',
    'Shipping $5.00\n$25.00 total', 'Shipping $5.00', 'Shipping $5.00']);
  assert.strictEqual(cards[0].link.getAttribute('aria-description'), 'Shipping $5.00, $11.25 total');
});

const nine = () => Array.from({ length: 9 }, (_, i) => card(String(i + 1), { left: (i % 5) * 200 }));
const everyKind = { 1: price(5), 2: { kind: 'price', price: 6.79, standard: true }, 3: { kind: 'free' },
  4: { kind: 'pickup' }, 5: null };

test('every card holds at most two lines, whatever is known about it', async () => {
  const cards = nine();
  const t = await load(cards, { known: everyKind, checking: ['6'], skipped: ['7'] });
  t.see();
  assert.deepStrictEqual(cards.map(labelOf), ['Shipping $5.00\n$11.25 total',
    'Shipping from $0.00\nusually $6.79', 'Free shipping', 'Pick-up only', 'Shipping unknown',
    'Checking shipping…', 'Shipping not checked', 'Checking shipping…', 'Checking shipping…']);
  assert.deepStrictEqual(cards.map(stateOf), ['price', 'price', 'free', 'pickup', 'unknown',
    'checking', 'stopped', 'checking', 'checking']);
  assert.ok(cards.every((c) => labelOf(c).split('\n').length <= 2));
  // The height is fixed in the stylesheet, so one line takes as much room as two.
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  assert.match(css, /\[data-vpf-label\]::after \{[^}]*\bheight: 32px;[^}]*white-space: pre;/);
});

test('a card that just failed to load is "not checked" and not "to go"', async () => {
  const cards = [card('1'), card('2', { left: 200 })];
  const t = await load(cards, { skipped: ['1'] });
  t.see();
  assert.strictEqual(labelOf(cards[0]), 'Shipping not checked');
  assert.strictEqual(labelOf(cards[1]), 'Checking shipping…');
  assert.strictEqual(t.bar.counts.toGo, 1);
});

test('once stopped, known answers stay and the rest say they were not checked', async () => {
  const cards = [card('1'), card('2', { left: 200 }), card('3', { left: 400 })];
  const t = await load(cards, { known: { 1: price(5) }, checking: ['3'], stopReason: 'refused' });
  t.see();
  assert.deepStrictEqual(cards.map(labelOf),
    ['Shipping $5.00\n$11.25 total', 'Shipping not checked\nPaused: see Shipping filter', 'Checking shipping…']);
  assert.strictEqual(cards[1].link.getAttribute('aria-description'), 'Shipping not checked, Paused: see Shipping filter');
  assert.strictEqual(t.bar.stopReason, 'refused');
});

test('a card with no price block is left alone and never looked up', async () => {
  const cards = [card('1', { breakdown: false }), card('2', { left: 200, breakdown: false }), card('3', { left: 400 })];
  const t = await load(cards, { known: { 1: price(50) } });
  t.see();
  unlabelled(cards[0]);
  unlabelled(cards[1]);
  assert.deepEqual([...t.pick()].map((p) => p.id), ['3']);
  assert.strictEqual(t.bar.counts.total, 1);
});

test("a reused card drops the old item's text at once", async () => {
  const c = card('1');
  const t = await load([c], { known: { 1: price(50) } });
  t.see();
  assert.ok(dimmed(c));
  c.link.setAttribute('href', '/items/2-hat');
  t.mutate([{ type: 'attributes', target: { closest: () => c } }]);
  assert.strictEqual(labelOf(c), 'Checking shipping…');
  assert.ok(!dimmed(c));
  assert.strictEqual(c.link.getAttribute('aria-description'), 'Checking shipping…');
});

test('new cards get their space at once, and the filter chip is put back', async () => {
  const cards = [];
  const t = await load(cards);
  const placed = t.placed;
  cards.push(card('1'));
  t.mutate([{ type: 'childList', target: {}, addedNodes: [{ matches: () => true }] }]);
  assert.strictEqual(labelOf(cards[0]), 'Checking shipping…');
  assert.strictEqual(t.placed, placed + 1);
});

test('switching the filter off clears everything, and on puts it back', async () => {
  const cards = [card('1'), card('2', { left: 200 })];
  const t = await load(cards, { known: { 1: price(50) } });
  t.see();
  assert.ok(dimmed(cards[0]));
  t.settings({ enabled: false, max: 10, freeOnly: false });
  cards.forEach(unlabelled);
  t.settings({ enabled: true, max: 10, freeOnly: false });
  assert.ok(dimmed(cards[0]));
  assert.strictEqual(labelOf(cards[1]), 'Checking shipping…');
});

const unlabelled = (c) => {
  assert.strictEqual(c.getAttribute('data-vpf-dim'), null);
  assert.strictEqual(labelOf(c), null);
  assert.strictEqual(stateOf(c), null);
  assert.strictEqual(c.link.getAttribute('aria-description'), null);
};

test('no labels when the filter is off', async () => {
  const c = card('1');
  const t = await load([c], { known: { 1: price(50) }, settings: { enabled: false } });
  t.see();
  unlabelled(c);
});

test('no labels away from a search page', async () => {
  const c = card('1');
  const t = await load([c], { known: { 1: price(50) }, pathname: '/items/9' });
  t.see();
  unlabelled(c);
  assert.strictEqual(t.bar.visible, false);
});

test('a dead lookup takes its labels and the filter away', async () => {
  const c = card('1');
  const t = await load([c], { known: { 1: price(50) } });
  t.see();
  assert.ok(dimmed(c) && labelOf(c));
  t.dead = true;
  t.change();
  unlabelled(c);
  assert.strictEqual(t.destroyed, true);
});
