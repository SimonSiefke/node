// Flags: --expose-gc
'use strict';

require('../common');
const { gcUntil } = require('../common/gc');
const assert = require('node:assert');
const { test } = require('node:test');

const cases = {
  'addEventListener': (controller, signal) => {
    signal.addEventListener('abort', () => controller);
  },
  'onabort': (controller, signal) => {
    signal.onabort = () => controller;
  },
};

for (const [name, listen] of Object.entries(cases)) {
  test(`collects a controller used by a listener of any() (${name})`, async () => {
    const refs = [];
    for (let i = 0; i < 10; i++) {
      const controller = new AbortController();
      const other = new AbortController();
      listen(controller, AbortSignal.any([controller.signal, other.signal]));
      refs.push(new WeakRef(controller));
    }
    // The last controller can still be referenced from the stack.
    await gcUntil(name, () => refs.filter((ref) => ref.deref()).length <= 1);
  });
}

test('keeps a composite signal with a listener while a source is alive', async () => {
  const controller = new AbortController();
  let calls = 0;
  for (let i = 0; i < 10; i++) {
    const other = new AbortController();
    const signal = AbortSignal.any([other.signal, controller.signal]);
    signal.addEventListener('abort', () => { calls++; });
  }
  for (let i = 0; i < 5; i++) await globalThis.gc({ execution: 'async' });
  controller.abort();
  assert.strictEqual(calls, 10);
});
