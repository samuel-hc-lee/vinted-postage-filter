// Runs on vinted.com.au. Connects the lookups (lookup.js) and the bar (bar.js)
// to the result cards. Only this file touches Vinted's part of the page.
(async () => {
  const CARD = '[data-testid="grid-item"]';
  const BUYER_PRICE = '[data-testid="total-combined-price"]';
  const BREAKDOWN = '[data-testid$="--breakdown"]'; // Vinted's "incl." price block
  const onScreen = new Set();
  const observed = new WeakSet();
  const described = new WeakMap(); // card -> the link we last described
  let bar = null;

  const onSearchPage = () => /^\/catalog(\/|$)/.test(location.pathname);
  const linkOf = (card) => card.querySelector('a[href*="/items/"]');
  const idOf = (link) => (link ? VPF.itemId(link.href) : null);
  const spotOf = (card) => card.querySelector(BREAKDOWN);

  // Whether someone is logged in to Vinted: its header has a "Sign up | Log in"
  // button only when nobody is. Null while there is no header to go by.
  const viewer = () => (document.querySelector('[data-testid="header--login-button"]') ? 'out'
    : document.querySelector('[data-testid="header-logo-id"]') ? 'in' : null);

  // Writing only real changes means an idle page sees no mutations from us.
  function set(el, name, value) {
    if (value === null) {
      if (el.hasAttribute(name)) el.removeAttribute(name);
    } else if (el.getAttribute(name) !== value) {
      el.setAttribute(name, value);
    }
  }

  // Labels are attributes drawn by style.css under the price. Adding elements
  // inside Vinted's cards could break its own rendering. An empty label still
  // holds its two lines.
  function show(card, spot, link, label, state, dim) {
    set(card, 'data-vpf-dim', dim ? '' : null);
    if (spot) {
      set(spot, 'data-vpf-label', label);
      set(spot, 'data-vpf-state', state);
    }

    // CSS-drawn text and faded cards say nothing to a screen reader.
    const before = described.get(card);
    if (before && (before !== link || !label)) before.removeAttribute('aria-description');
    if (link && label) {
      const why = !dim ? '' : lookup.settings.freeOnly ? ', not free' : ', over your limit';
      set(link, 'aria-description', label.replaceAll('\n', ', ') + why);
      described.set(card, link);
    } else {
      described.delete(card);
    }
  }

  function paint() {
    if (!bar) return;
    if (lookup.dead) return shutDown();
    const { settings, stopReason } = lookup;
    const active = settings.enabled && onSearchPage();
    const counts = { total: 0, toGo: 0, dimmed: 0, resting: lookup.resting }; // cards on screen

    for (const card of document.querySelectorAll(CARD)) {
      const spot = spotOf(card);
      const link = linkOf(card);
      const id = idOf(link);
      let label = null, state = null, dim = false;
      // A card with nowhere to put the text is left completely alone.
      if (active && id && spot) {
        const done = lookup.has(id);
        // Just failed to load: neither an answer nor something we are waiting on.
        const skipped = !done && lookup.skip(id);
        if (done) {
          const info = lookup.get(id);
          const price = VPF.parseMoney(card.querySelector(BUYER_PRICE)?.textContent.trim() ?? '');
          label = VPF.label(info, price);
          state = VPF.stateOf(info);
          dim = VPF.overLimit(info, settings);
        } else {
          const paused = !lookup.checking(id) && !!stopReason;
          label = VPF.pending(skipped, paused, lookup.resting && !lookup.checking(id));
          state = skipped || paused ? 'stopped' : 'checking';
        }
        if (onScreen.has(card)) {
          counts.total++;
          if (!done && !skipped) counts.toGo++;
          if (dim) counts.dimmed++;
        }
      }
      show(card, spot, link, label, state, dim);
    }
    updateBar(onSearchPage(), counts);
  }

  function updateBar(visible, counts) {
    bar.update({ visible, counts, settings: { ...lookup.settings }, stopReason: lookup.stopReason });
  }

  function measure(card) {
    const { top, left, right, bottom } = card.getBoundingClientRect();
    const width = Math.max(0, Math.min(right, innerWidth) - Math.max(left, 0));
    const height = Math.max(0, Math.min(bottom, innerHeight) - Math.max(top, 0));
    // Is the card's top really showing, not under a sticky header or banner?
    const clear = card.contains(document.elementFromPoint(left + 14, top + 14));
    // Cards above the screen come after those below it.
    return { card, clear, area: width * height, top: bottom < 0 ? 1e7 - top : top, left };
  }

  // Every unchecked card that can show an answer: those on screen first, then on
  // down the page, so labels are ready before the user scrolls to them. A card just
  // touching the edge has no area yet, but the observer won't report it again.
  function pick() {
    const wanted = [...document.querySelectorAll(CARD)].filter((card) => {
      const id = idOf(linkOf(card));
      return id && spotOf(card) && !lookup.has(id) && !lookup.skip(id);
    });
    return wanted.map(measure).sort(VPF.compareCards)
      .map(({ card, area }) => ({ id: idOf(linkOf(card)), visible: area > 0 || onScreen.has(card) }));
  }

  const lookup = VPFLookup.create({ pick, onChange: paint, isActive: onSearchPage });

  const inView = new IntersectionObserver((entries) => {
    for (const e of entries) e.isIntersecting ? onScreen.add(e.target) : onScreen.delete(e.target);
    paint();
    lookup.wake();
  });

  // Only a change seen on this page counts: another tab may still show the header
  // from before. It must last a moment, as the header can be rebuilt.
  let seen = viewer();
  let rechecking = null;
  function checkViewer() {
    if (rechecking || !viewer() || viewer() === seen) return;
    rechecking = setTimeout(() => {
      rechecking = null;
      const now = viewer();
      if (!now || now === seen) return;
      seen = now;
      lookup.setViewer(now);
    }, 1000);
  }

  function scan() {
    checkViewer();
    for (const card of document.querySelectorAll(CARD)) {
      if (!observed.has(card)) { observed.add(card); inView.observe(card); }
    }
    for (const card of onScreen) if (!card.isConnected) onScreen.delete(card);
    bar?.place(); // the page may have rebuilt its filter row
    paint();
    lookup.wake();
  }

  let pending = null;
  const scanNow = () => { clearTimeout(pending); pending = null; scan(); };
  const hasCard = (node) => !!(node.matches?.(CARD) || node.querySelector?.(CARD));
  const changes = new MutationObserver((list) => {
    // Before the next frame: a reused card must not keep the old item's label,
    // and a new card must not appear short and then grow. Everything else can
    // wait and be handled in one go.
    const urgent = list.some((m) => m.target.closest?.(CARD) || [...(m.addedNodes ?? [])].some(hasCard));
    if (urgent) scanNow();
    else pending ??= setTimeout(scanNow, 200);
  });

  const onVisibility = () => lookup.wake();

  // The extension was reloaded or removed: leave the page as we found it.
  function shutDown() {
    inView.disconnect();
    changes.disconnect();
    clearTimeout(pending);
    clearTimeout(rechecking);
    document.removeEventListener('visibilitychange', onVisibility);
    for (const card of document.querySelectorAll(CARD)) show(card, spotOf(card), null, null, null, false);
    bar.destroy();
    bar = null;
  }

  await lookup.start(seen);
  if (lookup.dead) return;
  bar = VPFBar.create({
    settings: { ...lookup.settings },
    onSettings: (settings) => { lookup.setSettings(settings); paint(); lookup.wake(); },
    onRetry: () => { lookup.retry(); paint(); },
  });
  changes.observe(document.body, { subtree: true, childList: true, characterData: true,
    attributes: true, attributeFilter: ['href'] });
  document.addEventListener('visibilitychange', onVisibility);
  scan();
})();
