// Looks up shipping prices, many at once, and keeps what it learns. This is the
// part that protects the Vinted account: when in doubt, don't fetch.
globalThis.VPFLookup = (() => {
  // The small price address Vinted's own pages use (about 1 KB an item).
  const urlOf = (id) => `https://api.edge.vinted.com.au/pricing/public/api/v1/items/${id}/services`;
  const AT_ONCE = 12;
  // Vinted counts lookups and answers 429 "Rate limit exceeded" past a limit it
  // does not publish. Measured 31 Dec 2026, logged out: refused after about 90 in
  // 4 s; 78 in 75 s was fine. So: at most this many in any minute, in all tabs.
  const LIMIT = 70;
  const STAMP_MS = 900;       // how often a running batch saves that it is still sending
  const WINDOW_MS = 61000;    // a minute, and a little over to cover STAMP_MS
  const RESERVE = 30;         // of those, kept for cards on screen
  // Slow mode: fewer lookups, and none for cards that are not on screen.
  const SLOW_LIMIT = 30;
  const SLOW_AT_ONCE = 4;
  const TIMEOUT_MS = 10000;
  const MAX_FAILURES = 3;     // failures in a row before stopping
  const PREFIX = 'item:';
  const REFUSALS = [403, 429, 503];
  const GONE = [404, 410];    // sold or removed: says nothing about Vinted or us

  function create({ pick, onChange, isActive }) {
    let settings = { enabled: true, max: 10, freeOnly: false, zeroIsFree: false, slow: false };
    let collapsed = false;
    const known = new Map();  // item id -> {info, t}; info null = unknown
    const oddItems = new Set(); // answered properly but without a price: a repeat isn't a failure
    const unreached = new Set(); // ids whose request failed; left alone until retry()
    let refused = false;      // saved: applies to every tab until retry()
    let trouble = '';         // 'unreadable' | 'offline' | 'storage', this tab only
    let failures = 0;
    let repeats = 0;          // oddItems seen again in a row; past AT_ONCE they do count
    const checking = new Set();
    let dead = false;
    let started = false;
    let running = false;
    let again = false;
    let resting = false;      // cards on screen are waiting for the limit
    let painting = null;
    let viewer = null;        // 'in' or 'out' of a Vinted account; prices differ
    let era = 0;              // counts logins and logouts, to drop answers from before
    let forgetting = false;
    let changes = 0;          // user changes, so an older read can't undo them

    // True once the extension has been reloaded or removed under this tab.
    function gone() {
      if (dead) return true;
      let orphaned;
      try { orphaned = !!chrome.runtime && !chrome.runtime.id; } catch { orphaned = true; }
      if (orphaned) { dead = true; notify(); }
      return dead;
    }

    // A fault in the page code must not break pacing or stopping.
    function notify() { try { onChange(); } catch (e) { console.error(e); } }

    // Results arrive in bunches: repaint once for each bunch.
    function notifySoon() {
      painting ??= setTimeout(() => { painting = null; notify(); }, 30);
    }

    const stopReason = () => (refused ? 'refused' : trouble);

    const has = (id) => {
      const entry = known.get(id);
      return !!entry && (entry.info === null || VPF.isFresh(entry, Date.now()));
    };

    const canRun = () => started && !gone() && !stopReason() && settings.enabled &&
      !forgetting && !document.hidden && isActive();

    async function save(values) {
      try { await chrome.storage.local.set(values); return true; } catch { gone(); return false; }
    }

    function adoptSettings(stored) {
      const next = { ...settings };
      for (const key of Object.keys(next)) if (stored?.[key] !== undefined) next[key] = stored[key];
      const differs = Object.keys(next).some((key) => next[key] !== settings[key]);
      settings = next;
      return differs;
    }

    function adoptItem(id, entry) {
      if (forgetting || !VPF.isFresh(entry, Date.now()) || entry.info === undefined) return false;
      const old = known.get(id);
      if (old && (old.t >= entry.t || (!entry.info && has(id)))) return false;
      if (!entry.info) oddItems.add(id);
      known.set(id, entry);
      return true;
    }

    function forget() {
      era++;
      known.clear();
      oddItems.clear();
      unreached.clear();
      failures = repeats = 0;
    }

    // Vinted gives other prices to someone logged in, such as $2.49 where a visitor
    // sees "from $0.00". So nothing learned before a login or logout is used after it.
    async function setViewer(next) {
      if (!next || next === viewer || gone()) return;
      viewer = next;
      let stored;
      forgetting = true;
      try {
        stored = await chrome.storage.local.get(null);
        if (stored.viewer !== next) {
          forget();
          await chrome.storage.local.remove(Object.keys(stored).filter((key) => key.startsWith(PREFIX)));
          // Last, so that if this is cut short the next page does it again.
          await chrome.storage.local.set({ viewer: next });
        }
      } catch {
        viewer = null;
        if (started) storageFailed();
      }
      forgetting = false;
      if (started) { notify(); wake(); }
    }

    // Without storage there is no limit, so say why nothing is happening.
    function storageFailed() {
      if (gone()) return;
      trouble = 'storage';
      notify();
    }

    // Takes in what other tabs have saved.
    function adopt(stored, changesBefore) {
      let differs = false;
      if (stored.refused && !refused) refused = differs = true;
      if (changes === changesBefore && adoptSettings(stored.settings)) differs = true;
      for (const [key, entry] of Object.entries(stored)) {
        if (key.startsWith(PREFIX) && adoptItem(key.slice(PREFIX.length), entry)) differs = true;
      }
      if (differs) notify();
    }

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    // Runs while holding the shared lock. Looks up what the page wants, as far as
    // the limit allows. Returns 'more' to go straight on, 'wait' if the rest has to
    // wait for the limit, or '' when there is nothing left to do.
    async function step() {
      if (!canRun()) return '';
      const before = changes;
      let stored;
      try { stored = await chrome.storage.local.get(null); } catch { storageFailed(); return ''; }
      adopt(stored, before);
      if (!canRun()) return '';

      const now = Date.now();
      // [time, count] pairs. A time in the future (the clock was changed) counts as now.
      const sent = (Array.isArray(stored.sent) ? stored.sent : [])
        .map(([t, n]) => [Math.min(t, now), n]).filter(([t]) => now - t < WINDOW_MS);
      if (stored.sent?.some?.(([t]) => t > now) && !await save({ sent })) { storageFailed(); return ''; }
      const { slow } = settings;
      const began = era;
      const free = (slow ? SLOW_LIMIT : LIMIT) - sent.reduce((sum, [, n]) => sum + n, 0);

      let wanted;
      try { wanted = pick(); } catch (e) { console.error(e); return ''; }
      wanted = wanted.filter(({ id, visible }) => (visible || !slow) && /^\d+$/.test(id) && !has(id) && !unreached.has(id));
      const allowed = wanted.filter(({ visible }, i) => i < (visible ? free : free - RESERVE));
      const held = wanted.some((card) => card.visible && !allowed.includes(card));
      if (held !== resting) { resting = held; notifySoon(); }
      // Slow mode asks the page again after every few, so that its small allowance
      // isn't spent on cards already scrolled past.
      const queue = slow ? allowed.slice(0, SLOW_AT_ONCE) : [...allowed];
      if (!queue.length) return wanted.length ? 'wait' : '';

      // Counted before they are sent, in case this tab goes away, and corrected
      // afterwards to what was really sent and when it finished.
      const count = queue.length;
      if (!await save({ sent: [...sent, [now, count]] })) { storageFailed(); return ''; }

      const more = allowed.length > count;
      const left = wanted.length > count;
      // If this tab goes away, its last save has to cover what it sent last.
      let stamped = now;
      const stamp = () => {
        stamped = Date.now();
        return save({ sent: [...sent, [stamped, count]] });
      };
      const stop = new AbortController();
      const found = {};
      await Promise.all(Array.from({ length: slow ? SLOW_AT_ONCE : AT_ONCE }, async () => {
        // Switching slow mode ends the batch, so the new pace applies at once.
        while (queue.length && canRun() && settings.slow === slow) {
          if (Date.now() - stamped < STAMP_MS) await lookUp(queue.shift().id, stop, found);
          else if (!await stamp()) return storageFailed();
        }
      }));
      await save({ ...(began === era ? found : {}), sent: [...sent, [Date.now(), count - queue.length]] });
      notify();
      return more ? 'more' : left || queue.length ? 'wait' : '';
    }

    async function lookUp(id, stop, found) {
      const began = era;
      checking.add(id);
      notifySoon();
      let status = 0, info = null, failed = false, answered = false;
      try {
        const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(TIMEOUT_MS)]);
        const res = await fetch(urlOf(id), { credentials: 'include', signal });
        status = res.status;
        if (res.ok) {
          const text = await res.text();
          try {
            const data = JSON.parse(text);
            answered = true;
            info = VPF.parseShipping(data);
          } catch {}
        }
      } catch {
        // A refusal stands even if something else went wrong afterwards.
        failed = true;
      }
      checking.delete(id);
      notifySoon();

      if (REFUSALS.includes(status)) {
        const first = !refused;
        refused = true;
        stop.abort();         // drop the others that are still on their way
        if (first) await save({ refused: Date.now() });
      } else if (began !== era) {
        return;               // priced for whoever was here before
      } else if (failed) {
        if (stop.signal.aborted) return;
        // Not a result, so has() stays false. Skipped so that one item that
        // always fails can't use up all the failures by itself.
        unreached.add(id);
        if (++failures >= MAX_FAILURES) trouble ||= 'offline';
      } else {
        const entry = { info, t: Date.now() };
        known.set(id, entry);
        // Unknowns are saved too. Otherwise they would be all that is left to look
        // up after a refresh, and three in a row would stop everything.
        if (info || answered || GONE.includes(status)) found[PREFIX + id] = entry;
        if (info) failures = repeats = 0;
        else if (!GONE.includes(status) &&
          (!oddItems.has(id) || ++repeats > AT_ONCE) && ++failures >= MAX_FAILURES) {
          trouble ||= 'unreadable';
        }
        if (!info && answered) oddItems.add(id);
      }
    }

    async function wake() {
      if (running) { again = true; return; }
      if (!canRun()) return;
      running = true;
      try {
        do {
          again = false;
          const next = navigator.locks ? await navigator.locks.request('vpf-lookup', step) : await step();
          // Out of allowance. Wait without the lock, then ask the page afresh.
          if (next === 'wait' && canRun()) await sleep(1000);
          if (next) again = true;
        } while (again && canRun());
      } catch (e) {
        console.error(e);
      } finally {
        running = resting = false;
      }
    }

    // Another tab changed something. Read the latest rather than trusting the
    // event, which may be an old echo of this tab's own change.
    async function onStored(changed, area) {
      if ((area && area !== 'local') || gone()) return;
      let differs = false;
      if (changed.viewer?.newValue && changed.viewer.newValue !== viewer) {
        viewer = changed.viewer.newValue;
        forget();
        differs = true;
      }
      for (const [key, { newValue }] of Object.entries(changed)) {
        if (key.startsWith(PREFIX) && adoptItem(key.slice(PREFIX.length), newValue)) differs = true;
      }
      const shared = ['settings', 'collapsed', 'refused'].filter((key) => key in changed);
      if (shared.length) {
        const before = changes;
        let stored;
        try { stored = await chrome.storage.local.get(shared); } catch { gone(); return; }
        if (shared.includes('refused') && refused !== !!stored.refused) {
          refused = !!stored.refused;
          differs = true;
        }
        if (changes === before) {
          if (shared.includes('settings') && adoptSettings(stored.settings)) differs = true;
          if (shared.includes('collapsed') && collapsed !== (stored.collapsed === true)) {
            collapsed = stored.collapsed === true;
            differs = true;
          }
        }
      }
      if (differs) { notify(); wake(); }
    }

    async function start(who) {
      if (gone()) return;
      await setViewer(who);
      try { chrome.storage.onChanged?.addListener(onStored); } catch {}
      let stored = {};
      // If this fails, every lookup reads storage again first, and won't fetch.
      try { stored = await chrome.storage.local.get(null); } catch { gone(); }
      if (changes === 0) {
        adoptSettings(stored.settings);
        collapsed = stored.collapsed === true;
      }
      if (stored.refused) refused = true;
      const now = Date.now();
      const expired = [];
      for (const [key, entry] of Object.entries(stored)) {
        if (!key.startsWith(PREFIX)) continue;
        if (VPF.isFresh(entry, now) && entry.info !== undefined) adoptItem(key.slice(PREFIX.length), entry);
        else expired.push(key);
      }
      if (expired.length) {
        try { chrome.storage.local.remove(expired)?.catch(() => {}); } catch {}
      }
      started = true;
      notify();
    }

    function setSettings(next) {
      changes++;
      adoptSettings(next);
      if (!gone()) save({ settings: { ...settings } });
      notify();
      wake();
    }

    function setCollapsed(value) {
      changes++;
      collapsed = !!value;
      if (!gone()) save({ collapsed });
      notify();
    }

    function retry() {
      if (gone()) return;
      // Only lift a refusal the user has been shown.
      if (refused) {
        refused = false;
        try { chrome.storage.local.remove('refused')?.catch(() => {}); } catch { gone(); }
      }
      trouble = '';
      failures = repeats = 0;
      unreached.clear();
      const unknown = [...known].filter(([, entry]) => !entry.info).map(([id]) => id);
      for (const id of unknown) known.delete(id);
      try { chrome.storage.local.remove(unknown.map((id) => PREFIX + id))?.catch(() => {}); } catch { gone(); }
      notify();
      wake();
    }

    return {
      start, wake, retry, setViewer, setSettings, setCollapsed, has,
      skip: (id) => unreached.has(id),  // pick() passes over these
      get: (id) => (has(id) ? known.get(id).info : null),
      get settings() { return { ...settings }; },
      get collapsed() { return collapsed; },
      checking: (id) => checking.has(id),
      get resting() { return resting; },
      get stopReason() { return stopReason(); },
      get dead() { return dead; },
    };
  }

  return { create };
})();
