// Pure logic: reading shipping out of Vinted's price data, and deciding what to dim.
// No page or browser access here, so test/core.test.js can run it in Node.
globalThis.VPF = (() => {
  const HOUR_MS = 60 * 60 * 1000;
  const TTL_MS = 24 * HOUR_MS;

  const itemId = (href) => (String(href).match(/\/items\/(\d+)/) || [])[1] || null;

  // Returns one of:
  //   { kind: 'free' }
  //   { kind: 'pickup' }
  //   { kind: 'price', price, standard }  standard = Vinted shows "from
  //                                       $0.00"; price is the usual one
  //   null                                could not tell
  function parseShipping(data) {
    const services = data?.services;
    const shipping = services?.shipping;
    if (services?.pickup_only === true || shipping?.pickup_only === true) return { kind: 'pickup' };
    const amount = (price) =>
      (price?.currency_code === 'AUD' && /^\d+(\.\d+)?$/.test(price.amount) ? Number(price.amount) : NaN);
    const final = amount(shipping?.final_price);
    const original = amount(shipping?.original_price);
    if (final > 0) return { kind: 'price', price: final, standard: false };
    // Vinted's own rule: $0.00 is only free if there is no choice of delivery.
    const choice = shipping?.pricing_rule?.additional_info?.multiple_shipping_options_available;
    if (final === 0 && choice === false) return { kind: 'free' };
    if (final === 0 && original > 0) return { kind: 'price', price: original, standard: true };
    return null;
  }

  // Strict: a misread price would put a wrong total on a card.
  function parseMoney(text) {
    const m = String(text).trim().match(/^\$(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?$/);
    return m ? Number(m[1].replace(/,/g, '') + (m[2] || '')) : null;
  }

  const stateOf = (info) => (['price', 'free', 'pickup'].includes(info?.kind) ? info.kind : 'unknown');

  // With a thousands comma, as Vinted writes it. Not left to the browser's locale.
  const dollars = (n) =>
    `$${(Math.round(n * 100) / 100).toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ',')}`;

  // The text under a card's price, never more than two lines. inclPrice is the
  // card's price with buyer fee, or null if it was not found.
  function label(info, inclPrice) {
    const state = stateOf(info);
    if (state === 'unknown') return 'Shipping unknown';
    if (state === 'pickup') return 'Pick-up only';
    if (state === 'free') return 'Free shipping';
    // Vinted offers $0.00 on some delivery option, so show that and the usual
    // price. No total: it would repeat the price just above.
    if (info.standard) return `Shipping from $0.00\nusually ${dollars(info.price)}`;
    const first = `Shipping ${dollars(info.price)}`;
    return Number.isFinite(inclPrice) ? `${first}\n${dollars(inclPrice + info.price)} total` : first;
  }

  // For an item with no answer yet.
  const pending = (failed, paused, resting) => (paused ? 'Shipping not checked\nPaused: see Shipping filter'
    : failed ? 'Shipping not checked'
      : resting ? 'Waiting to check shipping\nUp to a minute' : 'Checking shipping…');

  // Only dims when a price is known. Unknown and pick-up items stay visible.
  // "from $0.00" items go by their usual price, or count as free if zeroIsFree.
  function overLimit(info, { max, freeOnly, zeroIsFree }) {
    if (!info || info.kind !== 'price') return false;
    if (info.standard && zeroIsFree) return false;
    if (freeOnly) return true;
    return max !== null && info.price > max;
  }

  function parseMax(value) {
    const s = String(value).trim();
    const n = Number(s);
    return s !== '' && Number.isFinite(n) && n >= 0 ? n : null;
  }

  // Something was entered that is not a usable limit. Empty means no limit.
  const isBadMax = (value) => String(value).trim() !== '' && parseMax(value) === null;

  // Lookup order: label visible to the user first, then most visible area, then
  // reading order.
  const compareCards = (a, b) =>
    b.clear - a.clear || Math.round(b.area / 1000) - Math.round(a.area / 1000) ||
    a.top - b.top || a.left - b.left;

  // The bar's progress message, about the cards on screen only.
  function progress({ total, toGo, dimmed, resting }) {
    if (!total) return 'No items on screen';
    if (toGo && resting) return `Waiting up to a minute · ${toGo} to go`;
    if (toGo) return `Checking · ${toGo} to go`;
    return `All checked · ${dimmed} dimmed on screen`;
  }

  // "from $0.00" prices are kept briefly: a $0.00 page may show a real price once
  // the user logs in.
  const isFresh = (entry, now) =>
    !!entry && now - entry.t >= 0 && now - entry.t < (entry.info?.standard ? HOUR_MS : TTL_MS);

  return { itemId, parseShipping, parseMoney, stateOf, label, pending, overLimit, parseMax, isBadMax,
    compareCards, progress, isFresh };
})();
