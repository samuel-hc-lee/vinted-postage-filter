// The "Shipping" filter chip among Vinted's own, and its dropdown. It only shows
// what content.js passes to update() and reports what the user did; it saves and
// looks up nothing. Everything is in shadow roots, so neither side's CSS leaks,
// and Vinted's own nodes are never moved or changed.
globalThis.VPFBar = (() => {
  const FLAG_MS = 800;      // typing pause before a bad limit is flagged
  const ANNOUNCE_MS = 1500; // so screen readers skip states that pass quickly
  const SETTLE_MS = 700;    // no page changes for this long: React has started up
  const SETTLE_MAX_MS = 5000;
  const GIVE_UP_MS = 30000;
  const DOUBLE_MS = 600;    // the second click of a double-click comes within this
  const PRICE_BUTTON = '[data-testid="catalog--price-filter--trigger"]';
  const PHONE_BUTTON = 'button[data-testid="trigger"]';
  const SELECTED = '[data-testid^="catalog--selected-filter"]';
  const STOPPED = {
    refused: 'Paused: Vinted asked us to slow down or refused a lookup. ' +
      'Wait a few minutes, then press Try again.',
    unreadable: "Paused: couldn't read shipping 3 times in a row. " +
      "Vinted's page may have changed. You can try again later.",
    offline: "Paused: couldn't reach Vinted. Check your internet connection, then press Try again.",
    storage: "Paused: Chrome couldn't save the filter's data. " +
      'Free up some disk space, then press Try again.',
  };

  const icon = (cls, path) => `<svg class="${cls}" viewBox="0 0 16 16" width="16" height="16" ` +
    `aria-hidden="true"><path fill="currentColor" d="${path}"/></svg>`;
  const CHEVRON = icon('chevron', 'M2.47 4.47a.75.75 0 0 1 1.06 0L8 8.94l4.47-4.47a.75.75 0 1 1 ' +
    '1.06 1.06l-5 5a.75.75 0 0 1-1.06 0l-5-5a.75.75 0 0 1 0-1.06');
  const WARNING = icon('warning', 'M8 1.5 15.5 14.5H.5zM7.25 6v4h1.5V6zm0 5.25v1.5h1.5v-1.5z');
  const CROSS = icon('cross', 'M3.53 2.47 8 6.94l4.47-4.47 1.06 1.06L9.06 8l4.47 4.47-1.06 1.06' +
    'L8 9.06l-4.47 4.47-1.06-1.06L6.94 8 2.47 3.53z');

  const CHIP_CSS = `
    :host { display: block; position: relative; margin: 0 8px 8px 0; color: #5a6566;
      font-size: 14px; font-weight: 375; font-style: normal; line-height: 18px;
      letter-spacing: normal; text-align: left; text-transform: none; white-space: normal;
      color-scheme: light; }
    :host([data-spot=phone]) { display: inline-block; vertical-align: top; margin-bottom: 0; }
    :host([data-spot=float]) { position: fixed; left: 16px; bottom: 16px; margin: 0;
      z-index: 2147483000; }
    *, *::before, *::after { box-sizing: border-box; }
    [hidden] { display: none !important; }
    button, input { font: inherit; letter-spacing: inherit; margin: 0;
      scroll-margin-top: 80px; } /* clear of a sticky header when tabbed to */
    button { cursor: pointer; }
    button:focus-visible, input[type=checkbox]:focus-visible {
      outline: 2px solid #007782; outline-offset: 2px; }
    .chip { display: inline-flex; align-items: center; height: 36px; padding: 8px 12px;
      border: 1px solid #b6bebf; border-radius: 999px; background: #fff; color: #5a6566;
      white-space: nowrap; }
    .chip span { color: #15191a; }
    .chip:hover { background: #edf2f2; }
    .chip svg { flex: none; }
    .chevron, .cross { margin-left: 8px; }`;

  const TEMPLATE = `
    <style>${CHIP_CSS}
      :host([data-spot=float]) .chip { box-shadow: 0 4px 12px rgba(21,25,26,.12); }
      .chip.activated { background: #ebfafa; border-color: #007782; }
      .chip.activated:hover, .chip[aria-expanded=true] { background: #c9f0ee; border-color: #007782; }
      .chip[aria-expanded=true] .chevron { transform: rotate(180deg); }
      .warning { color: #b3261e; margin-right: 6px; }
      .panel { position: absolute; top: 48px; left: 0; z-index: 20; width: 340px; background: #fff;
        border-radius: 6px; box-shadow: 0 4px 12px rgba(21,25,26,.12); }
      :host([data-spot=float]) .panel { top: auto; bottom: 48px; max-height: calc(100vh - 80px);
        overflow-y: auto; }
      .block { padding: 16px; }
      .panel > :not([hidden]) ~ * { border-top: 1px solid #e4e7e7; }
      .field { display: block; margin-bottom: 4px; font-weight: 500; line-height: 20px; }
      input[type=number] { display: block; width: 100%; height: 44px; padding: 0 16px;
        border: 1px solid #b6bebf; border-radius: 6px; background: #fff; color: #15191a;
        font-size: 16px; line-height: 20px; outline: none; -moz-appearance: textfield;
        appearance: textfield; }
      input::-webkit-inner-spin-button, input::-webkit-outer-spin-button {
        -webkit-appearance: none; }
      input[type=number]:focus { border-color: #007782; box-shadow: 0 0 0 .5px #007782; }
      /* A 1 px colour change alone is easy to miss for keyboard users. */
      input[type=number]:focus-visible { box-shadow: 0 0 0 1px #007782; }
      input[type=number]:disabled { background: #edf2f2; color: #5a6566; }
      input[type=number][aria-invalid=true] { border-color: #b3261e;
        box-shadow: 0 0 0 .5px #b3261e; }
      input[type=number][aria-invalid=true]:focus-visible { box-shadow: 0 0 0 1px #b3261e; }
      .hint, .error { margin-top: 4px; font-size: 12px; line-height: 16px; }
      .error { color: #b3261e; }
      .option { display: flex; align-items: center; gap: 16px; padding: 12px 16px; cursor: pointer;
        font-size: 16px; line-height: 22px; }
      .option > span { flex: 1; min-width: 0; }
      .title { display: block; color: #15191a; font-weight: 500; }
      .about { display: block; }
      input[type=checkbox] { flex: none; position: relative; width: 24px; height: 24px;
        appearance: none; border: 2px solid #8a9495; border-radius: 6px; background: #fff;
        cursor: pointer; }
      input[type=checkbox]:checked { border-color: #007782; background: #007782; }
      input[type=checkbox]:checked::after { content: ''; position: absolute; left: 6px; top: 2px;
        width: 6px; height: 12px; border: solid #fff; border-width: 0 2px 2px 0;
        transform: rotate(45deg); }
      .foot { padding: 12px 16px; font-size: 12px; line-height: 16px; }
      .foot span { display: block; }
      .status { font-variant-numeric: tabular-nums; }
      .notice { color: #15191a; }
      .why { margin: 0 0 12px; }
      .retry { width: 100%; height: 44px; border: 0; border-radius: 6px; background: #007782;
        color: #fff; font-size: 16px; font-weight: 500; line-height: 22px; }
      .retry:hover { background: #00626b; }
      @media (forced-colors: active) {
        input[type=checkbox] { appearance: auto; }
        input[type=checkbox]::after { display: none; }
        input[type=number]:focus-visible { outline: 2px solid; }
        .panel, .retry { border: 1px solid; }
      }
    </style>
    <button class="chip" type="button" aria-haspopup="dialog" aria-expanded="false">${WARNING}<span></span>${CHEVRON}</button>
    <div class="panel" role="dialog" aria-label="Shipping filter" hidden>
      <div class="block notice" hidden><p class="why"></p><button class="retry" type="button">Try again</button></div>
      <div class="block">
        <label class="field" for="max">Maximum</label>
        <input type="number" id="max" min="0" step="0.5" placeholder="$" aria-label="Maximum shipping in dollars">
        <div class="hint" id="hint" hidden>Not used while Free shipping only is on.</div>
        <div class="error" id="error" role="alert" hidden>Maximum must be 0 or more. No shipping limit is applied.</div>
      </div>
      <label class="option"><span><span class="title" id="free-title">Free shipping only</span></span>
        <input type="checkbox" id="free" aria-labelledby="free-title"></label>
      <label class="option"><span><span class="title" id="zero-title">Count “from $0.00” as free</span>
        <span class="about" id="zero-about">Otherwise the usual price counts</span></span>
        <input type="checkbox" id="zero" aria-labelledby="zero-title" aria-describedby="zero-about"></label>
      <label class="option"><span><span class="title" id="slow-title">Slow mode</span>
        <span class="about" id="slow-about">Asks Vinted less often, so prices take longer to appear</span></span>
        <input type="checkbox" id="slow" aria-labelledby="slow-title" aria-describedby="slow-about"></label>
      <label class="option"><span><span class="title" id="on-title">Show shipping prices</span>
        <span class="about" id="on-about">Off also stops dimming</span></span>
        <input type="checkbox" id="on" aria-labelledby="on-title" aria-describedby="on-about"></label>
      <div class="foot"><span class="status"></span><span class="by">Added by Postage Filter</span></div>
    </div>`;

  // The filled chip in Vinted's row of selected filters.
  const FILLED = `<style>${CHIP_CSS}
      .chip { background: #edf2f2; }
    </style><button class="chip" type="button"><span></span>${CROSS}</button>`;

  const ANNOUNCER = `<style>span { position: fixed; width: 1px; height: 1px; overflow: hidden;
    clip-path: inset(50%); white-space: nowrap; }</style><span role="status"></span>`;

  // Writing only real changes keeps frequent updates from disturbing the page.
  const put = (el, prop, value) => { if (el[prop] !== value) el[prop] = value; };
  const attr = (el, name, value) => {
    if (value === null) el.removeAttribute(name);
    else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  };

  const dollars = (n) => `$${n.toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ',')}`;

  const shadow = (html) => {
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = html;
    return { host, root };
  };

  // Climbs from el (a few levels at most) to the item that sits directly in a
  // row passing `test`, or null. Vinted wraps its chips in a few divs.
  function itemInRow(el, test) {
    for (let i = 0; i < 4 && el.parentElement; i++, el = el.parentElement) {
      if (test(getComputedStyle(el.parentElement))) return el;
    }
    return null;
  }

  const shown = (el) => !!el && el.getClientRects().length > 0;

  // React can mismatch or redo its work if the page changes while it starts.
  function whenSettled(run) {
    const watch = () => {
      let quiet;
      const changes = new MutationObserver(wait);
      const done = () => {
        changes.disconnect();
        clearTimeout(quiet);
        clearTimeout(cap);
        run();
      };
      const cap = setTimeout(done, SETTLE_MAX_MS);
      function wait() { clearTimeout(quiet); quiet = setTimeout(done, SETTLE_MS); }
      changes.observe(document.body, { subtree: true, childList: true });
      wait();
    };
    if (document.readyState === 'complete') watch();
    else addEventListener('load', watch, { once: true });
  }

  function create({ settings, onSettings, onRetry }) {
    const { host, root } = shadow(TEMPLATE);
    const filled = shadow(FILLED);
    const speaker = shadow(ANNOUNCER);
    const $ = (selector) => root.querySelector(selector);
    const chip = $('.chip'), label = $('.chip span'), warning = $('.warning'), panel = $('.panel'),
      max = $('#max'), error = $('#error'), free = $('#free'), zero = $('#zero'), slow = $('#slow'), hint = $('#hint'), on = $('#on'), notice = $('.notice'),
      why = $('.why'), status = $('.status'), retry = $('.retry');
    const filledChip = filled.root.querySelector('.chip');
    const filledLabel = filled.root.querySelector('span');
    const announcer = speaker.root.querySelector('span');

    const state = { visible: false, settings: { ...settings }, stopReason: '',
      counts: { total: 0, toGo: 0, dimmed: 0 } };
    let ready = false;
    let destroyed = false;

    // A bad limit is flagged after a pause or on leaving the box, so that
    // half-typed numbers are left alone. The typed text is never changed.
    let flagTimer = null;
    const isBad = () => !max.disabled && (max.validity.badInput || VPF.isBadMax(max.value));
    function flag() {
      clearTimeout(flagTimer);
      const bad = isBad();
      attr(max, 'aria-invalid', String(bad));
      attr(max, 'aria-describedby', bad ? 'error' : max.disabled ? 'hint' : null);
      put(error, 'hidden', !bad);
    }

    let announceTimer = null;
    let pending = '';
    function announce(message, forget) {
      if (forget) put(announcer, 'textContent', '');
      if (message === pending) return;
      pending = message;
      clearTimeout(announceTimer);
      if (message) announceTimer = setTimeout(() => put(announcer, 'textContent', message), ANNOUNCE_MS);
    }

    // What the filled chip says, or '' when nothing is being filtered.
    function filterText() {
      const { enabled, freeOnly } = state.settings;
      const limit = state.settings.max ?? null;
      if (!enabled) return '';
      if (freeOnly) return 'Free shipping';
      return limit === null ? '' : `Shipping up to ${dollars(limit)}`;
    }

    function render() {
      const { visible, stopReason, counts } = state;
      const { enabled, freeOnly } = state.settings;
      const limit = state.settings.max ?? null;
      const halted = enabled && !!stopReason;
      const filter = filterText();

      put(on, 'checked', !!enabled);
      put(free, 'checked', !!freeOnly);
      put(zero, 'checked', !!state.settings.zeroIsFree);
      put(slow, 'checked', !!state.settings.slow);
      const disabledChanged = max.disabled !== !!freeOnly;
      put(max, 'disabled', !!freeOnly);
      put(hint, 'hidden', !freeOnly);
      // Comparing numbers leaves "7.50" or a rejected entry as the user typed it.
      const stale = root.activeElement !== max && VPF.parseMax(max.value) !== limit;
      if (stale) max.value = limit ?? '';
      if (stale || disabledChanged) flag();

      attr(warning, 'hidden', halted ? null : '');
      if (chip.classList.contains('activated') !== !!filter) chip.classList.toggle('activated', !!filter);

      // Focus must leave a button about to be hidden, or it drops to the page.
      // Not to the Max box: arrow keys meant to scroll would change the limit.
      if (!halted && root.activeElement === retry) chip.focus();
      // At the top of the dropdown, so Try again is in reach in a short window.
      put(notice, 'hidden', !halted);
      const reason = halted ? STOPPED[stopReason] || 'Paused.' : '';
      put(why, 'textContent', reason);
      put(status, 'textContent', !enabled ? 'Shipping prices are off'
        : halted ? 'Shipping paused' : VPF.progress(counts));

      put(filledLabel, 'textContent', filter);
      attr(filledChip, 'aria-label', `Remove filter: ${filter}`);
      placeFilled();
      nameChip();

      const done = enabled && counts.total > 0 && !counts.toGo;
      const message = !visible ? '' : halted ? reason : done ? VPF.progress(counts) : '';
      // Old text goes when a check starts or a stop ends, so that the same words
      // are spoken again next time. Screens already checked leave it alone.
      const forget = !visible || !enabled ||
        (!halted && (counts.toGo > 0 || announcer.textContent.startsWith('Paused')));
      announce(message, forget);
    }

    // Where no row of selected filters says what is on, the chip says it itself. Not
    // in Vinted's wide row, where a longer chip pushes the others to the next line.
    // Not while the dropdown is open: a wider chip can move to the next line, and
    // the dropdown would jump away from under the user's typing.
    // Nor during a click: the row would shift and the click would miss its target.
    const PAUSED = 'Shipping paused';
    let pressed = false;
    function nameChip() {
      if (pressed) return;
      const halted = state.settings.enabled && !!state.stopReason;
      const text = halted ? PAUSED : (host.dataset.spot !== 'row' && !inFilled && filterText()) || 'Shipping';
      if (label.textContent === text) return;
      if (!panel.hidden && !halted && label.textContent !== PAUSED) return;
      label.textContent = text;
      fit();
    }

    // Keeps the dropdown inside the window on both sides.
    function fit() {
      if (panel.hidden) return;
      const room = document.documentElement.clientWidth;
      const width = Math.min(340, room - 16);
      const { left } = host.getBoundingClientRect();
      const shift = Math.max(Math.min(0, room - 8 - width - left), 8 - left);
      panel.style.width = `${width}px`;
      panel.style.left = `${shift}px`;
    }

    function setOpen(open) {
      put(panel, 'hidden', !open);
      attr(chip, 'aria-expanded', String(open));
      nameChip();
      fit();
    }

    // If something keeps taking our chip out of Vinted's rows, stop putting it
    // back there for a while rather than fight over it.
    const removals = [];
    let gaveUp = false;
    function countRemoval() {
      const now = Date.now();
      removals.push(now);
      while (now - removals[0] > 10000) removals.shift();
      if (removals.length <= 8 || gaveUp) return;
      gaveUp = true;
      setTimeout(() => { gaveUp = false; removals.length = 0; place(); }, GIVE_UP_MS);
    }

    let inRow = false;    // the chip is inside Vinted's part of the page
    let inFilled = false; // so is the filled chip
    let held = null;      // our focused control, to focus again after a rebuild

    function spot(name) {
      attr(host, 'data-spot', name);
      inRow = name !== 'float';
      // The floating chip is outside <body>, where Vinted sets its font.
      const font = inRow ? '' : getComputedStyle(document.body).fontFamily;
      if (host.style.fontFamily !== font) host.style.fontFamily = font;
    }

    function placeChip() {
      // After Price in the filter row.
      const price = gaveUp ? null : document.querySelector(PRICE_BUTTON);
      const slot = shown(price) ? price.parentElement?.parentElement?.parentElement : null;
      if (slot?.parentElement) {
        spot('row');
        if (host.parentNode !== slot.parentNode ||
          !(slot.compareDocumentPosition(host) & Node.DOCUMENT_POSITION_FOLLOWING)) slot.after(host);
        return;
      }
      // Narrow windows: beside "Filters".
      const button = gaveUp ? null : [...document.querySelectorAll(PHONE_BUTTON)]
        .find((el) => shown(el) && /filter/i.test(el.textContent));
      if (button) {
        const item = itemInRow(button, (s) => s.display.includes('flex') &&
          !s.flexDirection.startsWith('column')) || button;
        spot('phone');
        if (host.parentNode !== item.parentNode) item.before(host);
        return;
      }
      // Nowhere known: bottom left, so the filter can always be reached. Before
      // the body, which makes it the first thing Tab reaches.
      spot('float');
      if (host.parentNode !== document.documentElement) {
        document.documentElement.insertBefore(host, document.body);
      }
    }

    function placeFilled() {
      let item = null;
      if (ready && state.visible && !gaveUp && filterText()) {
        const last = [...document.querySelectorAll(SELECTED)].filter(shown).pop();
        if (last) item = itemInRow(last, (s) => s.flexWrap === 'wrap');
      }
      inFilled = !!item;
      if (!item) return filled.host.remove();
      if (filled.host.parentNode !== item.parentNode) item.after(filled.host);
    }

    function place() {
      if (!ready || destroyed) return;
      if (!state.visible) {
        inRow = inFilled = false;
        held = null;
        setOpen(false);
        host.remove();
        filled.host.remove();
        return;
      }
      placeChip();
      placeFilled();
      nameChip();
      fit();
      // A rebuilt row drops focus to the page. The box keeps its text and caret.
      if (held && (document.activeElement ?? document.body) === document.body) {
        // The filled chip may not come back, as in the phone layout.
        (held.isConnected ? held : chip).focus({ preventScroll: true });
      }
    }

    function change(next) {
      state.settings = next;
      render();
      onSettings({ ...next });
    }

    root.addEventListener('input', (event) => {
      // Only the control that was used is read, so a box left stale by another
      // tab's change can't overwrite that change.
      const next = { ...state.settings };
      if (event.target === on) next.enabled = on.checked;
      if (event.target === free) next.freeOnly = free.checked;
      if (event.target === zero) next.zeroIsFree = zero.checked;
      if (event.target === slow) next.slow = slow.checked;
      if (event.target === max) next.max = VPF.parseMax(max.value);
      change(next);
      if (event.target === max) {
        clearTimeout(flagTimer);
        if (isBad()) flagTimer = setTimeout(flag, FLAG_MS); else flag();
      }
    });
    max.addEventListener('change', flag);
    // Not when the blur is only the row being rebuilt under the user's typing.
    max.addEventListener('blur', () => queueMicrotask(() => {
      if (!host.isConnected || root.activeElement === max) return;
      flag();
      render();
    }));
    // Scrolling the page over a focused number box would change the number.
    max.addEventListener('wheel', () => max.blur(), { passive: true });

    chip.addEventListener('click', () => setOpen(panel.hidden));
    // A click with no detail came from the keyboard.
    const byKeyboard = (event) => event.detail === 0;
    // The settings move up when Try again goes, under a second click meant for it.
    let retried = -Infinity;
    panel.addEventListener('click', (event) => {
      if (Date.now() - retried > DOUBLE_MS) return;
      event.preventDefault();
      event.stopPropagation();
    }, true);
    retry.addEventListener('click', (event) => {
      retried = Date.now();
      // Focus must not be on the button when it hides.
      if (byKeyboard(event)) chip.focus(); else retry.blur();
      state.stopReason = '';
      render();
      onRetry();
    });
    filledChip.addEventListener('click', (event) => {
      const next = { ...state.settings };
      if (next.freeOnly) next.freeOnly = false; else next.max = null;
      // After a mouse click the focus is left alone: on our chip, Space would open
      // the dropdown instead of scrolling the page.
      if (byKeyboard(event)) chip.focus(); else held = null;
      change(next);
    });

    for (const ours of [{ host, root }, filled]) {
      ours.root.addEventListener('focusin', (event) => { held = event.target; });
      ours.root.addEventListener('focusout', () => queueMicrotask(() => {
        if (ours.host.isConnected) held = root.activeElement ?? filled.root.activeElement;
      }));
    }

    const release = () => setTimeout(() => { // after the click that follows
      pressed = false;
      nameChip();
    }, 50);
    document.addEventListener('pointerdown', () => { pressed = true; }, true);
    document.addEventListener('pointerup', release, true);
    document.addEventListener('pointercancel', release, true);
    // Close like Vinted's dropdowns: a press or focus anywhere else, which covers
    // opening one of Vinted's own filters. Capture, in case the page stops events.
    const outside = (event) => {
      if (!panel.hidden && !event.composedPath().includes(host)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    document.addEventListener('click', (event) => { if (byKeyboard(event)) outside(event); }, true);
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || panel.hidden) return;
      event.preventDefault();
      event.stopPropagation();
      chip.focus();
      setOpen(false);
    }, true);
    addEventListener('resize', place);

    render();
    whenSettled(() => {
      if (destroyed) return;
      ready = true;
      document.documentElement.insertBefore(speaker.host, document.body);
      place();
      // Put back at once when the row is rebuilt, so nothing flickers.
      new MutationObserver(() => {
        if (destroyed || !state.visible || !((inRow && !host.isConnected) || (inFilled && !filled.host.isConnected))) return;
        countRemoval();
        place();
      }).observe(document.documentElement, { subtree: true, childList: true });
    });

    return {
      place,
      update(next) {
        const was = state.visible;
        Object.assign(state, next, { settings: { ...next.settings }, counts: { ...next.counts } });
        render();
        if (state.visible !== was) place();
      },
      // Leaves nothing of ours on the page.
      destroy() {
        destroyed = true;
        clearTimeout(announceTimer);
        panel.hidden = true; // or Escape would still be caught
        for (const { host: ours } of [{ host }, filled, speaker]) ours.remove();
      },
    };
  }

  return { create };
})();
