// The toolbar popup. It only edits the saved `settings`; open Vinted tabs see the
// change through chrome.storage and follow it.
(() => {
  const DEFAULTS = { enabled: true, max: 10, freeOnly: false, zeroIsFree: false, slow: false }; // as in lookup.js
  const FLAG_MS = 800; // typing pause before a bad limit is flagged

  const $ = (id) => document.getElementById(id);
  const on = $('on'), max = $('max'), free = $('free'), zero = $('zero'), slow = $('slow'), error = $('error'), hint = $('hint'),
    paused = $('paused'), problem = $('problem');

  let stored = {};  // `settings` as saved, including anything this popup doesn't show
  let edits = 0;
  let flagTimer = null;

  const say = (text) => { problem.textContent = text; problem.hidden = !text; };

  function flag() {
    clearTimeout(flagTimer);
    const bad = !max.disabled && VPF.isBadMax(max.value);
    max.setAttribute('aria-invalid', String(bad));
    max.setAttribute('aria-describedby', bad ? 'error' : 'hint');
    error.hidden = !bad;
    hint.hidden = bad;
    hint.textContent = max.disabled && free.checked ? 'Not used while Free shipping only is on.'
      : 'Shipping only. Empty means no limit.';
  }

  function render() {
    const settings = { ...DEFAULTS, ...stored };
    on.checked = !!settings.enabled;
    free.checked = !!settings.freeOnly;
    zero.checked = !!settings.zeroIsFree;
    slow.checked = !!settings.slow;
    max.disabled = !!settings.freeOnly;
    // Comparing numbers leaves "7.50" or a rejected entry as the user typed it.
    if (max.disabled || (document.activeElement !== max && VPF.parseMax(max.value) !== settings.max)) {
      max.value = settings.max ?? '';
    }
    flag();
  }

  async function load() {
    const before = edits;
    const data = await chrome.storage.local.get(['settings', 'refused']);
    paused.hidden = !data.refused;
    $('search').hidden = !paused.hidden; // room for the notice without scrolling
    // An edit made while reading is newer; its own change event reads again.
    if (edits === before) {
      stored = { ...data.settings };
      render();
    }
  }

  // Written at once, with no read first: the popup can close at any moment.
  async function save(change) {
    edits++;
    stored = { ...DEFAULTS, ...stored, ...change };
    try {
      await chrome.storage.local.set({ settings: stored });
      say('');
    } catch {
      say("Couldn't save that. Close this and try again.");
    }
  }

  on.addEventListener('change', () => save({ enabled: on.checked }));
  free.addEventListener('change', () => { save({ freeOnly: free.checked }); render(); });
  zero.addEventListener('change', () => save({ zeroIsFree: zero.checked }));
  slow.addEventListener('change', () => save({ slow: slow.checked }));
  max.addEventListener('input', () => {
    save({ max: VPF.parseMax(max.value) });
    // Half-typed numbers are left alone; a corrected one is cleared at once.
    clearTimeout(flagTimer);
    if (VPF.isBadMax(max.value)) flagTimer = setTimeout(flag, FLAG_MS); else flag();
  });
  max.addEventListener('change', flag);
  max.addEventListener('blur', render);

  const unreadable = () => say("Couldn't read your settings. Close this and try again.");

  async function start() {
    try {
      $('version').textContent = `Version ${chrome.runtime.getManifest().version}`;
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && ('settings' in changes || 'refused' in changes)) load().catch(unreadable);
      });
      await load();
      // Disabled until now, so an early click cannot save defaults over the settings.
      on.disabled = free.disabled = zero.disabled = slow.disabled = false;
    } catch {
      unreadable();
    }
  }
  start();
})();
