// Flags: --expose-gc --experimental-stream-iter
'use strict';

// A signal from AbortSignal.any() that is listened to stays alive for as long
// as one of its sources can abort it, and is collected together with them.

require('../common');
const { gcUntil } = require('../common/gc');
const assert = require('node:assert');
const { EventEmitter, once } = require('node:events');
const { Readable } = require('node:stream');
const { from, pull } = require('node:stream/iter');
const { test } = require('node:test');

async function collectGarbage() {
  for (let i = 0; i < 5; i++) await globalThis.gc({ execution: 'async' });
}

const cases = {
  'addEventListener': (controller, signal) => {
    signal.addEventListener('abort', () => controller);
  },
  'onabort': (controller, signal) => {
    signal.onabort = () => controller;
  },
  'events.once': (controller, signal) => {
    const emitter = new EventEmitter();
    emitter.controller = controller;
    once(emitter, 'event', { signal });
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

// The sources of a composite signal, of which only the one of `controller` is
// still used. It is the first or the last one.
function getSources(controller, i) {
  const { signal } = new AbortController();
  return i % 2 ? [signal, controller.signal] : [controller.signal, signal];
}

test('keeps a composite signal with a listener while a source is alive', async () => {
  const controller = new AbortController();
  let calls = 0;
  for (let i = 0; i < 10; i++) {
    const signal = AbortSignal.any(getSources(controller, i));
    signal.addEventListener('abort', () => { calls++; });
  }
  await collectGarbage();
  controller.abort();
  assert.strictEqual(calls, 10);
});

test('keeps a composite signal used by events.once() while a source is alive', async () => {
  const controller = new AbortController();
  let calls = 0;
  for (let i = 0; i < 10; i++) {
    const signal = AbortSignal.any(getSources(controller, i));
    once(new EventEmitter(), 'event', { signal }).catch(() => { calls++; });
  }
  await collectGarbage();
  controller.abort();
  await new Promise(setImmediate);
  assert.strictEqual(calls, 10);
});

test('releases a composite signal when events.once() is done', async () => {
  const controller = new AbortController();
  const refs = [];
  for (let i = 0; i < 10; i++) {
    const emitter = new EventEmitter();
    const signal = AbortSignal.any([controller.signal]);
    const promise = once(emitter, 'event', { signal });
    emitter.emit('event');
    await promise;
    refs.push(new WeakRef(signal));
  }
  await gcUntil('events.once', () => refs.filter((ref) => ref.deref()).length <= 1);
  controller.abort();
});

test('keeps a composite signal with a timeout when another source is collected', async () => {
  const refs = [];
  for (let i = 0; i < 10; i++) {
    const { signal } = new AbortController();
    const composite = AbortSignal.any([signal, AbortSignal.timeout(2 ** 30)]);
    composite.addEventListener('abort', () => {});
    refs.push(new WeakRef(composite));
  }
  await collectGarbage();
  assert.strictEqual(refs.filter((ref) => ref.deref()).length, 10);
});

// These functions pass on a signal that is only held weakly by the signal that
// aborts it.
const weaklyHeld = {
  'Readable.prototype.reduce': (callback, signal) =>
    Readable.from([1]).reduce((_, value, options) => callback(options.signal), 0, { signal }),
  'stream/iter': async (callback, signal) => {
    for await (const _ of pull(from('a'), (_, options) => callback(options.signal), { signal }));
  },
};

for (const [name, run] of Object.entries(weaklyHeld)) {
  test(`keeps a composite signal of a weakly held signal (${name})`, async () => {
    const controller = new AbortController();
    let started = 0;
    let calls = 0;
    for (let i = 0; i < 10; i++) {
      run((signal) => new Promise((resolve, reject) => {
        started++;
        AbortSignal.any([signal]).addEventListener('abort', () => reject(new Error('aborted')));
      }), controller.signal).catch(() => { calls++; });
    }
    while (started < 10) await new Promise(setImmediate);
    await collectGarbage();
    controller.abort();
    await new Promise(setImmediate);
    assert.strictEqual(calls, 10);
  });
}

test('releases a composite signal when a stream/iter pipeline is done', async () => {
  const controller = new AbortController();
  const refs = [];
  const transform = (chunk, { signal }) => {
    if (chunk === null) return chunk;
    const composite = AbortSignal.any([signal]);
    composite.addEventListener('abort', () => {});
    refs.push(new WeakRef(composite));
    return chunk;
  };
  for (let i = 0; i < 10; i++) {
    for await (const _ of pull(from('a'), transform, { signal: controller.signal }));
  }
  assert.strictEqual(refs.length, 10);
  await gcUntil('stream/iter', () => refs.filter((ref) => ref.deref()).length <= 1);
  controller.abort();
});
