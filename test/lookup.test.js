// Runs the real core.js and lookup.js against a pretend clock, storage, lock
// and network, so hours pass in milliseconds. One vm context = one tab.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const scripts = ['core.js', 'lookup.js'].map((f) =>
  new vm.Script(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), { filename: f }));
const copy = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const flush = async () => { for (let i = 0; i < 4; i++) await new Promise(setImmediate); };
const aud = (amount) => ({ amount, currency_code: 'AUD' });
const body = (original, final) => JSON.stringify({ services: { shipping: { original_price: aud(original),
  final_price: aud(final), pricing_rule: { additional_info: { multiple_shipping_options_available: true } } } } });
const PRICE = body('9', '9');
const ABOUT = body('5', '0');
const LIMIT = 70, AT_ONCE = 12, RESERVE = 30;
const many = (n, from = 1) => Array.from({ length: n }, (_, i) => String(from + i));

// Replies for the pretend network: status and body after `ms`, or a failure.
const reply = (status = 200, body = PRICE, ms = 300) => ({ status, body, ms });
const offline = (ms = 100) => ({ fail: true, ms });
const hang = () => ({ ms: Infinity });

function world({ locks = true, events = true } = {}) {
  const w = { now: 1_000_000, store: {}, log: [], tabs: [], respond: () => reply() };
  let timers = [], seq = 0, lockQueue = [], holder = null;

  const later = (owner, fn, ms) => {
    const timer = { owner, fn, at: w.now + ms, seq: ++seq };
    timers.push(timer);
    return timer;
  };

  w.advance = async (ms) => {
    const end = w.now + ms;
    for (;;) {
      await flush();
      timers.sort((a, b) => a.at - b.at || a.seq - b.seq);
      if (!timers.length || timers[0].at > end) break;
      const timer = timers.shift();
      w.now = timer.at;
      timer.fn();
    }
    w.now = end;
    await flush();
  };

  function grant() {
    if (holder || !lockQueue.length) return;
    const next = holder = lockQueue.shift();
    Promise.resolve().then(next.fn).then(next.resolve, next.reject).finally(() => {
      if (holder === next) { holder = null; grant(); }
    });
  }

  function emit(changed) {
    if (!events) return;
    for (const t of w.tabs) {
      if (!t.closed) for (const fn of t.listeners) setImmediate(() => !t.closed && fn(copy(changed), 'local'));
    }
  }

  // A new tab (or a reloaded one) on the same browser profile.
  w.tab = async ({ ids = ['1', '2', '3', '4', '5', '6'], start = true, viewer } = {}) => {
    const t = { visible: () => true, closed: false, listeners: [], ids, picks: [], changes: 0, active: true, broken: false };
    const never = new Promise(() => {});
    const op = (fn) => () => {
      if (t.closed) return never;
      if (t.broken || !t.chrome.runtime.id) return Promise.reject(new Error('context invalidated'));
      return Promise.resolve(fn());
    };
    const local = {
      get: (keys) => {
        const result = op(() => copy(keys === null ? w.store
          : Object.fromEntries([].concat(keys).filter((k) => k in w.store).map((k) => [k, w.store[k]]))))();
        t.afterRead?.();     // something happens while the answer is on its way
        return result;
      },
      set: (values) => op(() => {
        t.duringWrite?.(values);
        const changed = {};
        for (const [k, v] of Object.entries(values)) {
          if (JSON.stringify(w.store[k]) === JSON.stringify(v)) continue;
          changed[k] = { oldValue: copy(w.store[k]), newValue: copy(v) };
          w.store[k] = copy(v);
        }
        emit(changed);
      })(),
      remove: (keys) => op(() => {
        const changed = {};
        for (const k of [].concat(keys)) {
          if (k in w.store) { changed[k] = { oldValue: w.store[k] }; delete w.store[k]; }
        }
        emit(changed);
      })(),
    };
    t.chrome = { runtime: { id: 'ext' }, storage: { local, onChanged: { addListener: (f) => t.listeners.push(f) } } };
    t.document = { hidden: false };

    // A signal is a list of functions to call when it aborts.
    const newSignal = () => ({ aborted: false, on: [] });
    const abort = (signal) => { signal.aborted = true; signal.on.splice(0).forEach((f) => f()); };
    const fetch = (url, { signal }) => new Promise((resolve, reject) => {
      const call = { tab: t, url, start: w.now, end: null };
      w.log.push(call);
      const r = w.respond(url, t);
      const fail = (no) => () => { call.end ??= w.now; no(new Error('Aborted')); };
      if (signal.aborted) return fail(reject)();
      signal.on.push(fail(reject));
      if (r.ms === Infinity) return;
      later(t, () => {
        if (signal.aborted) return;
        call.end = w.now;
        if (r.fail) return reject(new TypeError('Failed to fetch'));
        const text = () => new Promise((ok, no) => {
          if (r.bodyHangs) signal.on.push(fail(no)); else ok(r.body);
        });
        resolve({ status: r.status, ok: r.status >= 200 && r.status < 300, text });
      }, r.ms);
    });

    const sandbox = {
      chrome: t.chrome, document: t.document, console, fetch,
      navigator: locks ? { locks: { request: (name, fn) => new Promise((resolve, reject) => {
        lockQueue.push({ tab: t, fn, resolve, reject });
        grant();
      }) } } : {},
      setTimeout: (fn, ms) => later(t, fn, ms),
      Date: { now: () => w.now },
      AbortController: class {
        constructor() { this.signal = newSignal(); }
        abort() { abort(this.signal); }
      },
      AbortSignal: {
        timeout: (ms) => { const signal = newSignal(); later(t, () => abort(signal), ms); return signal; },
        any: (list) => {
          const signal = newSignal();
          for (const from of list) from.aborted ? abort(signal) : from.on.push(() => abort(signal));
          return signal;
        },
      },
    };
    vm.createContext(sandbox);
    for (const s of scripts) s.runInContext(sandbox);
    t.lookup = sandbox.VPFLookup.create({
      pick: () => {
        t.picks.push(w.now);
        return t.ids.filter((i) => !t.lookup.has(i) && !t.lookup.skip(i))
          .map((id) => ({ id, visible: t.visible(id) })).sort((a, b) => b.visible - a.visible);
      },
      onChange: () => t.changes++,
      isActive: () => t.active,
    });
    w.tabs.push(t);
    if (start) {
      await t.lookup.start(viewer);
      t.lookup.wake();
      await flush();
    }
    return t;
  };

  // Closing or reloading: the page's timers, request and lock all vanish.
  w.close = (t) => {
    t.closed = true;
    timers = timers.filter((x) => x.owner !== t);
    for (const call of w.log) if (call.tab === t && call.end === null) call.end = w.now;
    lockQueue = lockQueue.filter((x) => x.tab !== t);
    if (holder?.tab === t) { holder = null; grant(); }
  };

  return w;
}

// The rules that protect the account: never more than LIMIT lookups in any
// minute, or AT_ONCE at the same time, counting every tab.
function assertLimited(w, limit = LIMIT, atOnce = AT_ONCE) {
  const starts = w.log.map((c) => c.start).sort((a, b) => a - b);
  for (let i = limit; i < starts.length; i++) {
    assert.ok(starts[i] - starts[i - limit] >= 60000, `more than ${limit} in ${starts[i] - starts[i - limit]} ms`);
  }
  for (const c of w.log) {
    const during = w.log.filter((o) => o.start <= c.start && (o.end ?? Infinity) > c.start).length;
    assert.ok(during <= atOnce, `${during} at once`);
  }
}
const urls = (w) => w.log.map((c) => c.url.match(/^https:\/\/api\.edge\.vinted\.com\.au\/pricing\/public\/api\/v1\/items\/(\d+)\/services$/)[1]);
const OFF = { enabled: false, max: 10, freeOnly: false };
const ON = { ...OFF, enabled: true };

test('a screenful is looked up once each, 12 at a time', async () => {
  const w = world();
  const t = await w.tab({ ids: many(24) });
  assert.equal(w.log.length, 12);
  assert.equal(t.lookup.checking('1'), true);
  await w.advance(700);
  assert.deepEqual(urls(w), many(24));
  assertLimited(w);
  assert.deepEqual(copy(t.lookup.get('24')), { kind: 'price', price: 9, standard: false });
  assert.equal(t.lookup.checking('1'), false);
  assert.ok(w.store['item:24'].info);
});

test('never over the limit in any minute, but everything gets done', async () => {
  const w = world();
  const t = await w.tab({ ids: many(500) });
  await w.advance(5000);
  assert.equal(w.log.length, LIMIT);
  await w.advance(480000);
  assert.equal(w.log.length, 500);
  assert.equal(t.lookup.has('500'), true);
  assertLimited(w);
});

test('slow answers do not let extra lookups into a minute', async () => {
  const w = world();
  // A slow minute, then a quick one.
  w.respond = () => reply(200, PRICE, w.log.length <= LIMIT ? 3000 : 100);
  await w.tab({ ids: many(200) });
  await w.advance(300000);
  assert.equal(w.log.length, 200);
  assertLimited(w);
});

test('a check cut short only uses up what it really sent', async () => {
  const w = world();
  const t = await w.tab({ ids: many(70) });
  await w.advance(100);
  t.document.hidden = true;
  await w.advance(1000);
  assert.equal(w.log.length, 12);
  t.document.hidden = false;
  t.lookup.wake();
  await w.advance(5000);
  assert.equal(w.log.length, 70);
  assertLimited(w);
});

test('some of the limit is kept for cards on screen', async () => {
  const w = world();
  const t = await w.tab({ ids: many(300), start: false });
  t.visible = () => false;
  await t.lookup.start();
  t.lookup.wake();
  await w.advance(10000);
  assert.equal(w.log.length, LIMIT - RESERVE);
  t.ids = many(10, 1000);        // a new page, with these on screen
  t.visible = () => true;
  await w.advance(2000);
  assert.deepEqual(urls(w).slice(-10), many(10, 1000));
  assertLimited(w);
});

test('slow mode: 30 a minute over all tabs, 4 at once, everything still gets done', async () => {
  const w = world();
  w.store = { settings: { ...ON, slow: true } };
  const a = await w.tab({ ids: many(60) });
  const b = await w.tab({ ids: many(60, 101) });
  await w.advance(20000);
  assert.equal(w.log.length, 30);
  await w.advance(280000);
  assert.equal(w.log.length, 120);
  assert.ok(a.lookup.has('60') && b.lookup.has('160'));
  assertLimited(w, 30, 4);
});

test('slow mode only checks cards on screen', async () => {
  const w = world();
  w.store = { settings: { ...ON, slow: true } };
  const t = await w.tab({ ids: many(50), start: false });
  t.visible = (id) => Number(id) <= 8;
  await t.lookup.start();
  t.lookup.wake();
  await w.advance(120000);
  assert.deepEqual(urls(w), many(8));
  t.visible = (id) => Number(id) > 8 && Number(id) <= 16;   // scrolled down
  t.lookup.wake();
  await w.advance(5000);
  assert.deepEqual(urls(w), many(16));
});

test('switching slow mode on takes effect at once, in every tab', async () => {
  const w = world();
  await w.tab({ ids: many(70) });
  const b = await w.tab({ ids: [] });
  await w.advance(100);
  assert.equal(w.log.length, 12);
  b.lookup.setSettings({ ...ON, slow: true });
  await w.advance(20000);
  assert.equal(w.log.length, 30);
  assertLimited(w);
});

test('switching slow mode off and on again and again never beats the limit', async () => {
  const w = world();
  const t = await w.tab({ ids: many(300) });
  for (let i = 0; i < 200; i++) {
    t.lookup.setSettings({ ...ON, slow: i % 2 === 0 });
    await w.advance(700);
  }
  assertLimited(w);
});

test('two tabs share the limit and never repeat each other', async () => {
  for (const events of [true, false]) {
    const w = world({ events });
    await w.tab({ ids: many(150) });
    const b = await w.tab({ ids: many(150, 101) });
    await w.advance(260000);
    assert.deepEqual([...new Set(urls(w))].length, w.log.length);
    assert.equal(w.log.length, 250);
    assert.equal(b.lookup.has('101'), true);
    assertLimited(w);
  }
});

test('reloading, whenever it happens, does not reset the limit', async () => {
  for (const at of [0, 100, 299, 300, 301, 900, 5000]) {
    const w = world();
    for (let i = 0; i < 6; i++) {
      const t = await w.tab({ ids: many(96, 1 + 1000 * i) });
      await w.advance(at);
      w.close(t);
    }
    await w.tab({ ids: many(96, 9000) });
    await w.advance(600000);
    assert.ok(urls(w).includes('9095'), `lookups resume after reloads at ${at}`);
    assertLimited(w);
  }
});

test('nor if a tab goes away part-way through slow answers', async () => {
  for (const slow of [false, true]) for (const ms of [600, 2000, 3000]) for (const at of [2500, 6500, 13000]) {
    const w = world();
    w.store = { settings: { ...ON, slow } };
    w.respond = () => reply(200, PRICE, ms);
    const t = await w.tab({ ids: many(96) });
    await w.advance(at);
    w.close(t);
    w.respond = () => reply();
    await w.tab({ ids: many(96, 9000) });
    await w.advance(300000);
    assertLimited(w, slow ? 30 : LIMIT);
  }
});

test('slow mode keeps up with scrolling instead of finishing old screens', async () => {
  const w = world();
  w.store = { settings: { ...ON, slow: true } };
  const t = await w.tab({ ids: many(24) });
  for (const first of [101, 201]) {
    await w.advance(500);
    t.ids = many(12, first);
    t.lookup.wake();
  }
  await w.advance(5000);
  assert.ok(many(12, 201).every((id) => t.lookup.has(id)));
  assertLimited(w, 30, 4);
});

test('says when cards on screen are waiting for the limit, and not otherwise', async () => {
  const w = world();
  const t = await w.tab({ ids: many(100) });
  await w.advance(5000);
  assert.equal(t.lookup.resting, true);
  await w.advance(120000);
  assert.equal(t.lookup.resting, false);
  t.visible = () => false;     // only cards further down are waiting
  t.ids = many(100, 500);
  t.lookup.wake();
  await w.advance(5000);
  assert.equal(t.lookup.resting, false);
});

test('prices from before a login or logout are never used after it', async () => {
  const w = world();
  w.respond = () => reply(200, body('5.65', '0'));
  const out = await w.tab({ viewer: 'out' });
  await w.advance(1000);
  assert.equal(out.lookup.get('1').standard, true);
  w.close(out);
  // Still logged out: the saved prices do.
  w.close(await w.tab({ viewer: 'out' }));
  await w.advance(1000);
  assert.equal(w.log.length, 6);
  // Logged in: asked again, and right.
  w.respond = () => reply(200, body('5.65', '2.49'));
  const t = await w.tab({ viewer: 'in' });
  assert.equal(t.lookup.has('1'), false);
  await w.advance(1000);
  assert.deepEqual(copy(t.lookup.get('1')), { kind: 'price', price: 2.49, standard: false });
  assert.equal(w.store['item:1'].info.price, 2.49);
  assert.equal(w.log.length, 12);
  assertLimited(w);
});

test('prices saved by older versions are dropped once', async () => {
  const w = world();
  w.store = { settings: { ...ON, max: 7 }, 'item:1': { info: { kind: 'price', price: 5.65, standard: true }, t: w.now - 1000 } };
  const t = await w.tab({ ids: ['1'], viewer: 'in' });
  await w.advance(1000);
  assert.equal(t.lookup.get('1').price, 9);
  assert.equal(t.lookup.settings.max, 7);
  w.close(t);
  await w.tab({ ids: ['1'], viewer: 'in' });
  await w.advance(1000);
  assert.equal(w.log.length, 1);
});

test('logging in part-way through a batch, with another tab open: no old price survives', async () => {
  for (const at of [0, 100, 299, 300, 350, 700]) {
    const w = world();
    let price = '0';
    w.respond = () => reply(200, body('5.65', price));
    const a = await w.tab({ ids: many(30), viewer: 'out' });
    const b = await w.tab({ ids: many(30), viewer: 'out' });
    await w.advance(at);
    price = '2.49';
    a.lookup.setViewer('in');
    await w.advance(130000);
    for (const t of [a, b]) for (const id of many(30)) {
      assert.equal(t.lookup.get(id)?.price, 2.49, `item ${id} at ${at}`);
    }
    assert.ok(many(30).every((id) => w.store[`item:${id}`].info.price === 2.49));
    assertLimited(w);
  }
});

test('logging in while answers are on their way, with one tab: they are dropped', async () => {
  const w = world();
  let price = '0';
  w.respond = () => reply(200, body('5.65', price));
  const t = await w.tab({ viewer: 'out' });
  await w.advance(100);        // asked, not yet answered
  price = '2.49';
  t.lookup.setViewer('in');
  await w.advance(5000);
  for (const id of many(6)) assert.equal(t.lookup.get(id)?.price, 2.49, `item ${id}`);
  assert.equal(w.log.length, 12);
  assertLimited(w);
});

test('logging in and out over and over never beats the limit or lifts a refusal', async () => {
  const w = world();
  const t = await w.tab({ ids: many(200), viewer: 'out' });
  for (let i = 0; i < 100; i++) {
    t.lookup.setViewer(i % 2 ? 'out' : 'in');
    await w.advance(900);
  }
  assertLimited(w);
  w.respond = () => reply(429, '');
  await w.advance(70000);
  assert.equal(t.lookup.stopReason, 'refused');
  const count = w.log.length;
  t.lookup.setViewer(t.lookup.stopReason && 'in');
  t.lookup.setViewer('out');
  await w.advance(120000);
  assert.equal(t.lookup.stopReason, 'refused');
  assert.equal(w.log.length, count);
});

test('works without navigator.locks', async () => {
  const w = world({ locks: false });
  await w.tab({ ids: many(300) });
  await w.advance(300000);
  assert.equal(w.log.length, 300);
  assertLimited(w);
});

for (const status of [403, 429, 503]) {
  test(`${status} stops every tab at once and survives reloads until Try again`, async () => {
    const w = world();
    // The 10th is refused quickly, while the others are still on their way.
    w.respond = (url) => (url.includes('/10/') ? reply(status, '', 100) : reply());
    const a = await w.tab({ ids: many(96) });
    const b = await w.tab({ ids: many(96, 500) });
    await w.advance(20000);
    assert.equal(w.log.length, 12);
    assert.ok(w.log.every((c) => c.end - c.start <= 100), 'the rest are dropped');
    assert.equal(a.lookup.stopReason, 'refused');
    assert.equal(b.lookup.stopReason, 'refused');
    assert.equal(a.lookup.has('1'), false);
    assert.equal(a.lookup.skip('1'), false);

    w.close(a);
    const c = await w.tab({ ids: many(96) });
    await w.advance(100 * 3600000);
    assert.equal(c.lookup.stopReason, 'refused');
    assert.equal(w.log.length, 12);

    w.respond = () => reply();
    c.lookup.retry();
    await w.advance(240000);
    assert.equal(b.lookup.stopReason, '');
    assert.equal(c.lookup.has('96'), true);
    assert.equal(b.lookup.has('595'), true);
    assertLimited(w);
  });
}

test('a refusal holds without storage events too', async () => {
  const w = world({ events: false });
  w.respond = () => reply(429);
  await w.tab({ ids: ['1'] });
  const b = await w.tab({ ids: ['2'] });
  await w.advance(20000);
  assert.equal(w.log.length, 1);
  assert.equal(b.lookup.stopReason, 'refused');
});

test('Try again in a tab that has not seen a refusal does not lift it', async () => {
  const w = world({ events: false });
  const a = await w.tab({ ids: [] });
  w.respond = () => reply(429);
  await w.tab({ ids: ['1'] });
  await w.advance(5000);
  a.ids = ['9'];
  a.lookup.retry();
  await w.advance(10000);
  assert.equal(w.log.length, 1);
  assert.equal(a.lookup.stopReason, 'refused');
});

test('hammering Try again and the on/off box never beats the limit', async () => {
  const w = world();
  w.respond = () => reply(429, '', 50);
  const tabs = [await w.tab({ ids: many(96) }), await w.tab({ ids: many(96, 500) })];
  for (let i = 0; i < 400; i++) {
    await w.advance(50);
    const { lookup } = tabs[i % 2];
    lookup.retry();
    lookup.setSettings(OFF);
    lookup.setSettings(ON);
    lookup.wake();
  }
  assert.ok(w.log.length > AT_ONCE && w.log.length <= LIMIT);
  assertLimited(w);
});

test('hidden, off the search page, or switched off: nothing is fetched', async () => {
  const cases = [
    [(t) => { t.document.hidden = true; }, (t) => { t.document.hidden = false; t.lookup.wake(); }],
    [(t) => { t.active = false; }, (t) => { t.active = true; t.lookup.wake(); }],
    [(t) => t.lookup.setSettings(OFF), (t) => t.lookup.setSettings(ON)],
  ];
  for (const [off, on] of cases) {
    const w = world();
    const t = await w.tab({ ids: many(24), start: false });
    off(t);
    await t.lookup.start();
    t.lookup.wake();
    await w.advance(10000);
    assert.equal(w.log.length, 0);
    on(t);
    await w.advance(100);
    off(t);                        // and again, half way through
    await w.advance(100000);
    t.lookup.wake();
    await w.advance(10000);
    assert.equal(w.log.length, 12);
    on(t);
    await w.advance(20000);
    assert.equal(w.log.length, 24);
    assertLimited(w);
  }
});

test('wake() before start() does nothing', async () => {
  const w = world();
  const t = await w.tab({ start: false });
  t.lookup.wake();
  await w.advance(5000);
  assert.equal(w.log.length, 0);
});

test('offline: stops this tab only, starts nothing more, remembers nothing', async () => {
  const w = world();
  w.respond = () => offline();
  const t = await w.tab({ ids: many(96) });
  await w.advance(30000);
  assert.ok(w.log.length <= AT_ONCE + 3, `${w.log.length}`);   // those already on their way, and 3 more at most
  assert.equal(t.lookup.stopReason, 'offline');
  assert.equal(t.lookup.has('1'), false);
  assert.equal(t.lookup.skip('1'), true);
  assert.equal(w.store['item:1'], undefined);
  assert.equal(w.store.refused, undefined);
  w.respond = () => reply();
  const u = await w.tab({ ids: ['700'] });
  await w.advance(5000);
  assert.equal(u.lookup.stopReason, '');
  t.lookup.retry();
  assert.equal(t.lookup.skip('1'), false);
  await w.advance(130000);
  assert.equal(t.lookup.has('96'), true);
  assertLimited(w);
});

test('one item that always fails is tried once, and does not stop the rest', async () => {
  const w = world();
  w.respond = (url) => (url.includes('/2/') ? offline() : reply());
  const t = await w.tab();
  await w.advance(30000);
  assert.deepEqual(urls(w), many(6));
  assert.equal(t.lookup.stopReason, '');
  assert.equal(t.lookup.skip('2'), true);
  assert.equal(t.lookup.has('6'), true);
});

test('unreadable answers: 3 in a row stops, a good one resets', async () => {
  const w = world();
  const bad = new Set(['1', '2', '4', '5']);
  // Answers arrive in order: bad, bad, good, bad, bad, good.
  w.respond = (url) => { const id = url.match(/items\/(\d+)/)[1]; return reply(200, bad.has(id) ? '<html>' : PRICE, 100 * id); };
  const t = await w.tab();
  await w.advance(5000);
  assert.equal(t.lookup.stopReason, '');
  assert.equal(t.lookup.has('1'), true);
  assert.equal(t.lookup.get('1'), null);
  assert.equal(w.store['item:1'], undefined);
  for (const answer of [reply(200, '{}'), reply(500)]) {
    w.respond = () => answer;
    t.ids = many(3, answer.status);
    t.lookup.wake();
    await w.advance(5000);
    assert.equal(t.lookup.stopReason, 'unreadable');
    w.respond = () => reply();
    t.lookup.retry();
    await w.advance(5000);
    assert.equal(t.lookup.stopReason, '');
    assert.ok(t.lookup.get(t.ids[0]));
  }
});

test('404 and 410 are unknown and neither count nor reset', async () => {
  const w = world();
  w.respond = () => reply(404);
  const t = await w.tab();
  await w.advance(5000);
  assert.equal(w.log.length, 6);
  assert.equal(t.lookup.has('6'), true);
  assert.equal(t.lookup.stopReason, '');
  const v = world();
  v.respond = (url) => { const id = url.match(/items\/(\d+)/)[1]; return { ...(id === '3' ? reply(410) : offline()), ms: 100 * id }; };
  const u = await v.tab({ ids: many(4) });
  await v.advance(5000);
  assert.equal(u.lookup.stopReason, 'offline');
});

test('a hung request or body times out after 10 s and is not remembered', async () => {
  for (const slow of [hang(), { status: 200, ms: 100, bodyHangs: true }]) {
    const w = world();
    w.respond = () => slow;
    const t = await w.tab({ ids: ['1'] });
    await w.advance(9900);
    assert.equal(t.lookup.checking('1'), true);
    await w.advance(200);
    assert.equal(t.lookup.checking('1'), false);
    assert.equal(t.lookup.has('1'), false);
    assert.equal(t.lookup.skip('1'), true);
  }
});

test('"from $0.00" prices expire after 1 h, ordinary ones after 24 h', async () => {
  const w = world();
  w.respond = (url) => reply(200, url.includes('/1/') ? ABOUT : PRICE);
  const t = await w.tab({ ids: ['1', '2'] });
  await w.advance(10000);
  await w.advance(3600000);
  assert.equal(t.lookup.has('1'), false);
  assert.equal(t.lookup.has('2'), true);
  t.lookup.wake();
  await w.advance(10000);
  assert.deepEqual(urls(w), ['1', '2', '1']);
  await w.advance(24 * 3600000);
  await w.tab({ ids: [] });
  assert.equal(w.store['item:1'], undefined);
  assert.equal(w.store['item:2'], undefined);
});

test('settings and prices saved by 0.3.0 are used as they are', async () => {
  const w = world();
  w.store = { settings: { enabled: true, max: 7, freeOnly: false }, collapsed: true, lastLookupAt: w.now + 20000,
    'item:1': { info: { kind: 'free' }, t: w.now - 1000 } };
  const t = await w.tab({ ids: ['1', '2'] });
  await w.advance(1000);
  assert.deepEqual(urls(w), ['2']);
  assert.equal(t.lookup.settings.max, 7);
  assert.equal(t.lookup.collapsed, true);
  assert.deepEqual(copy(t.lookup.get('1')), { kind: 'free' });
});

test('settings changed in one tab are followed, not undone, by the other', async () => {
  for (const events of [true, false]) {
    const w = world({ events });
    const a = await w.tab({ ids: [] });
    const b = await w.tab({ ids: [] });
    a.lookup.setSettings({ enabled: false, max: 3, freeOnly: false });
    a.lookup.setCollapsed(true);
    await w.advance(1000);
    b.ids = ['1'];
    b.lookup.wake();
    await w.advance(1000);
    assert.deepEqual(w.store.settings, { enabled: false, max: 3, freeOnly: false, zeroIsFree: false, slow: false });
    assert.equal(b.lookup.settings.enabled, false);
    assert.equal(b.lookup.settings.max, 3);
    assert.equal(b.lookup.collapsed, events);
    assert.equal(w.log.length, 0);
  }
});

test('quick changes are not reverted by echoes of older ones', async () => {
  const w = world();
  const a = await w.tab({ ids: [] });
  for (const max of [1, 15, 15.5]) {
    a.lookup.setSettings({ enabled: true, max, freeOnly: false });
    assert.equal(a.lookup.settings.max, max);
  }
  await w.advance(10);
  assert.equal(a.lookup.settings.max, 15.5);
  assert.equal(w.store.settings.max, 15.5);
});

test('if storage fails, nothing is fetched and the tab says why, until Try again', async () => {
  for (const fails of ['read', 'write']) {
    const w = world();
    const t = await w.tab({ start: false });
    await t.lookup.start();
    if (fails === 'read') t.broken = true;
    else t.duringWrite = () => { throw new Error('quota'); };
    t.lookup.wake();
    await w.advance(10000);
    assert.equal(w.log.length, 0, fails);
    assert.equal(t.lookup.stopReason, 'storage', fails);
    t.broken = false;
    t.duringWrite = null;
    t.lookup.wake();
    await w.advance(10000);
    assert.equal(w.log.length, 0, 'stays stopped');
    t.lookup.retry();
    await w.advance(5000);
    assert.equal(t.lookup.stopReason, '');
    assert.equal(w.log.length, 6);
  }
});

test('an orphaned tab (extension reloaded) stops for good', async () => {
  const w = world();
  const t = await w.tab({ ids: many(96) });
  await w.advance(100);
  t.chrome.runtime.id = undefined;
  await w.advance(10000);
  t.lookup.wake();
  t.lookup.retry();
  await w.advance(10000);
  assert.equal(t.lookup.dead, true);
  assert.equal(w.log.length, 12);
});

test('only ever fetches a plain item number', async () => {
  const w = world();
  await w.tab({ ids: ['../1', '1?x', '', 'abc'] });
  await w.advance(5000);
  assert.equal(w.log.length, 0);
});

test('a clock set back does not lift the limit or jam it for good', async () => {
  const w = world();
  w.store.sent = [[w.now + 9e9, LIMIT]];
  await w.tab();
  await w.advance(59000);
  assert.equal(w.log.length, 0);
  await w.advance(3000);
  assert.equal(w.log.length, 6);
});

test('a failed item is not asked for again, even if the page does ask', async () => {
  const w = world();
  w.respond = () => offline();
  const t = await w.tab({ ids: ['1'] });
  await w.advance(1000);
  const { skip } = t.lookup;
  t.lookup.skip = () => false;
  t.lookup.wake();
  await w.advance(10000);
  assert.equal(skip('1'), true);
  assert.equal(w.log.length, 1);
});

test('unknown answers are remembered, so a refresh does not ask again or pause', async () => {
  const w = world();
  w.respond = (url) => reply(200, Number(url.match(/items\/(\d+)/)[1]) % 2 ? '{}' : PRICE);
  const a = await w.tab({ ids: many(12) });
  a.lookup.wake();
  await w.advance(5000);
  a.closed = true;
  const asked = w.log.length;
  const b = await w.tab({ ids: many(12) });
  b.lookup.wake();
  await w.advance(5000);
  assert.strictEqual(b.lookup.stopReason, '');
  assert.strictEqual(w.log.length, asked);
});

test('Try again asks once more about unknown items, without pausing over the same ones', async () => {
  const w = world();
  w.respond = () => reply(200, '{}');
  const a = await w.tab({ ids: many(3) });
  a.lookup.wake();
  await w.advance(3000);
  assert.strictEqual(a.lookup.stopReason, 'unreadable');
  a.lookup.retry();
  await w.advance(3000);
  assert.strictEqual(w.log.length, 6);
  assert.strictEqual(a.lookup.stopReason, '');
  a.ids = many(30, 100);          // new items that can't be read still stop it
  a.lookup.wake();
  await w.advance(5000);
  assert.strictEqual(a.lookup.stopReason, 'unreadable');
  assert.ok(w.log.length <= 6 + AT_ONCE + 3, String(w.log.length));
});

test('a page that is not price data at all is not remembered', async () => {
  const w = world();
  w.respond = () => reply(200, '<html>');
  const a = await w.tab({ ids: many(3) });
  a.lookup.wake();
  await w.advance(3000);
  assert.strictEqual(a.lookup.stopReason, 'unreadable');
  assert.deepStrictEqual(Object.keys(w.store).filter((k) => k.startsWith('item:')), []);
});

test('Try again soon stops if everything is still unreadable, however many are saved', async () => {
  const w = world();
  w.respond = () => reply(200, '{}');
  let t;
  for (let i = 0; i < 6; i++) {
    if (t) t.closed = true;
    t = await w.tab({ ids: many(120) });
    t.lookup.wake();
    await w.advance(61000);
  }
  const before = w.log.length;
  assert.ok(Object.keys(w.store).filter((k) => k.startsWith('item:')).length > 60);
  t.lookup.retry();
  await w.advance(61000);
  assert.strictEqual(t.lookup.stopReason, 'unreadable');
  assert.ok(w.log.length - before <= 2 * AT_ONCE + 3, String(w.log.length - before));
});
