const test = require('node:test');
const assert = require('node:assert');
require('../core.js');

// Just enough of a page and of chrome for popup.js.
async function open(saved) {
  const elements = {};
  const element = () => ({ value: '', checked: false, disabled: true, hidden: false, textContent: '', on: {},
    addEventListener(type, f) { this.on[type] = f; }, setAttribute(k, v) { this[k] = v; } });
  globalThis.document = { activeElement: null, getElementById: (id) => (elements[id] ||= element()) };
  const data = structuredClone(saved);
  const listeners = [];
  globalThis.chrome = {
    runtime: { getManifest: () => ({ version: '9.9.9' }) },
    storage: {
      local: { get: async () => structuredClone(data), set: async (v) => Object.assign(data, structuredClone(v)) },
      onChanged: { addListener: (f) => listeners.push(f) },
    },
  };
  delete require.cache[require.resolve('../popup.js')];
  require('../popup.js');
  await new Promise(setImmediate);
  const outside = async (change) => {
    Object.assign(data, change);
    listeners.forEach((f) => f(change, 'local'));
    await new Promise(setImmediate);
  };
  return { $: document.getElementById, data, outside };
}

test('a change keeps the other settings', async () => {
  const { $, data } = await open({ settings: { enabled: false, max: 7.5, freeOnly: false, other: 1 } });
  $('free').checked = true;
  $('free').on.change();
  assert.deepEqual(data.settings, { enabled: false, max: 7.5, freeOnly: true, zeroIsFree: false, slow: false, other: 1 });
  assert.equal($('max').disabled, true);
});

test('the "from $0.00" switch is saved, and starts off', async () => {
  const { $, data } = await open({ settings: { enabled: true, max: 5, freeOnly: false } });
  assert.equal($('zero').checked, false);
  assert.equal($('zero').disabled, false);
  $('zero').checked = true;
  $('zero').on.change();
  assert.deepEqual(data.settings, { enabled: true, max: 5, freeOnly: false, zeroIsFree: true, slow: false });
});

test('switches saved as on are shown as on', async () => {
  const { $ } = await open({ settings: { enabled: true, max: 5, freeOnly: false, zeroIsFree: true, slow: true } });
  assert.deepEqual(['on', 'free', 'zero', 'slow'].map((id) => $(id).checked), [true, false, true, true]);
});

test('the slow mode switch is saved', async () => {
  const { $, data } = await open({});
  assert.equal($('slow').checked, false);
  assert.equal($('slow').disabled, false);
  $('slow').checked = true;
  $('slow').on.change();
  assert.equal(data.settings.slow, true);
});

test('a bad limit saves no limit and keeps the typed text', async () => {
  const { $, data } = await open({});
  assert.equal($('max').value, 10);
  $('max').value = '-3';
  $('max').on.input();
  $('max').on.change();
  assert.equal(data.settings.max, null);
  assert.equal($('max').value, '-3');
  assert.equal($('error').hidden, false);
});

test('follows a Vinted tab', async () => {
  const { $, outside } = await open({});
  assert.equal($('paused').hidden, true);
  await outside({ settings: { enabled: false, max: null, freeOnly: false }, refused: 1 });
  assert.equal($('on').checked, false);
  assert.equal($('max').value, '');
  assert.equal($('paused').hidden, false);
});
