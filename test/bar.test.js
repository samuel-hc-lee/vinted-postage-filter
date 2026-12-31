// Runs the real core.js and bar.js with stand-ins for the page's elements, to guard
// what each control in the dropdown does. Layout and focus are checked by eye.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const scripts = ['core.js', 'bar.js'].map((f) =>
  new vm.Script(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), { filename: f }));

function element() {
  const attrs = new Map(), on = {}, found = {}, classes = new Set();
  return {
    on, style: {}, dataset: {}, hidden: false, checked: false, disabled: false, value: '', textContent: '',
    validity: { badInput: false }, isConnected: false, focused: 0,
    classList: { contains: (c) => classes.has(c), toggle: (c, v) => (v ? classes.add(c) : classes.delete(c)) },
    getAttribute: (n) => attrs.get(n) ?? null,
    setAttribute: (n, v) => attrs.set(n, v),
    removeAttribute: (n) => attrs.delete(n),
    addEventListener: (type, f) => { (on[type] ||= []).push(f); },
    querySelector: (s) => (found[s] ||= element()),
    attachShadow: () => element(),
    getBoundingClientRect: () => ({ left: 0 }),
    remove() {}, blur() {}, focus() { this.focused++; },
  };
}

function open(settings = {}) {
  const t = { now: 1000, saved: null, retries: 0 };
  const roots = [];
  const context = vm.createContext({
    Date: { now: () => t.now }, setTimeout: () => 0, clearTimeout() {}, queueMicrotask,
    addEventListener() {},
    document: {
      readyState: 'loading', documentElement: { clientWidth: 1000 }, addEventListener() {},
      createElement: () => {
        const host = element();
        host.attachShadow = () => { const root = element(); roots.push(root); return root; };
        return host;
      },
    },
  });
  for (const script of scripts) script.runInContext(context);
  const all = { enabled: true, max: 10, freeOnly: false, zeroIsFree: false, slow: false, ...settings };
  t.bar = context.VPFBar.create({ settings: all, onSettings: (s) => { t.saved = s; }, onRetry: () => t.retries++ });
  const [root, filled] = roots;
  t.$ = (s) => root.querySelector(s);
  t.filled = filled.querySelector('.chip');
  t.input = (el) => root.on.input.forEach((f) => f({ target: el }));
  // A click inside the dropdown: the panel sees it first and may stop it.
  t.click = (el, detail = 1) => {
    let stopped = false;
    const event = { target: el, detail, preventDefault() {}, stopPropagation: () => { stopped = true; } };
    t.$('.panel').on.click.forEach((f) => f(event));
    if (!stopped) (el.on.click || []).forEach((f) => f(event));
    return !stopped;
  };
  t.update = (stopReason) => t.bar.update({ visible: true, settings: all, stopReason,
    counts: { total: 8, toGo: 8, dimmed: 0, resting: false } });
  return t;
}

test('each switch changes its own setting and no other', () => {
  for (const [id, key] of [['#free', 'freeOnly'], ['#zero', 'zeroIsFree'], ['#slow', 'slow'], ['#on', 'enabled']]) {
    const t = open();
    const was = { enabled: true, max: 10, freeOnly: false, zeroIsFree: false, slow: false };
    assert.equal(t.$(id).checked, was[key]);
    t.$(id).checked = !was[key];
    t.input(t.$(id));
    assert.deepEqual({ ...t.saved }, { ...was, [key]: !was[key] });
  }
});

test('the limit is read from the box, and a bad one means none', () => {
  const t = open();
  t.$('#max').value = '5.50';
  t.input(t.$('#max'));
  assert.equal(t.saved.max, 5.5);
  t.$('#max').value = '-5';
  t.input(t.$('#max'));
  assert.equal(t.saved.max, null);
});

test('a double-click on Try again does not reach the setting that moves under it', () => {
  const t = open();
  t.update('refused');
  assert.equal(t.$('.notice').hidden, false);
  assert.match(t.$('.why').textContent, /Wait a few minutes/);
  t.click(t.$('.retry'));
  assert.equal(t.retries, 1);
  assert.equal(t.$('.notice').hidden, true);
  t.now += 200;
  assert.equal(t.click(t.$('#free'), 2), false);
  t.now += 1000;
  assert.equal(t.click(t.$('#free')), true);
});

test('removing the filled chip clears that filter; only the keyboard moves focus', () => {
  const t = open({ freeOnly: true });
  t.filled.on.click[0]({ detail: 1 });
  assert.equal(t.saved.freeOnly, false);
  assert.equal(t.saved.max, 10);
  assert.equal(t.$('.chip').focused, 0);
  t.filled.on.click[0]({ detail: 0 });
  assert.equal(t.saved.max, null);
  assert.equal(t.$('.chip').focused, 1);
});

test('switches saved as on are shown as on', () => {
  const t = open({ zeroIsFree: true, slow: true });
  assert.deepEqual(['#on', '#free', '#zero', '#slow'].map((s) => t.$(s).checked), [true, false, true, true]);
});
