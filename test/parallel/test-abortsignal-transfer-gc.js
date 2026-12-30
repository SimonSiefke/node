// Flags: --expose-internals --expose-gc
'use strict';

// The message ports that connect a transferred AbortSignal with the original
// one must be closed when one of the signals is not used any more.

const common = require('../common');
const assert = require('assert');
const { EventEmitter, getEventListeners, once } = require('events');
const { getAbortAlgorithmCount } = require('internal/abort_controller');
const { test } = require('node:test');
const { setTimeout } = require('timers/promises');
const { aborted, transferableAbortController, transferableAbortSignal } = require('util');
const { queryObjects } = require('v8');
const { Worker } = require('worker_threads');
const { gcUntil, onGC } = require('../common/gc');

const transfer = (signal) => structuredClone(signal, { transfer: [signal] });

// The ports of a collected signal are closed after some rounds.
async function collectGarbage() {
  for (let i = 0; i < 10; i++) {
    globalThis.gc();
    await new Promise(setImmediate);
  }
}

test('the received signal is not used', async () => {
  const { signal } = transferableAbortController();
  for (let i = 0; i < 10; i++) {
    transfer(signal);
  }
  assert.strictEqual(getAbortAlgorithmCount(signal), 10);
  await gcUntil('ports closed', () => getAbortAlgorithmCount(signal) === 0);
  // The original signal doesn't keep the closed ports either.
  await gcUntil('ports collected', () => queryObjects(MessagePort, { format: 'count' }) < 10);
});

test('the original signal is not used', async () => {
  let collected = 0;
  const ongc = () => { collected++; };
  const listener = common.mustNotCall();
  const run = () => {
    const signal = transfer(transferableAbortController().signal);
    // This can not happen any more, so it doesn't keep the signals alive.
    signal.addEventListener('abort', listener);
    onGC(signal, { ongc });
    // The listener of the composite signal also uses its source.
    const composite = AbortSignal.any([signal]);
    composite.addEventListener('abort', () => listener(signal));
    onGC(composite, { ongc });
    const frozen = AbortSignal.any([signal]);
    frozen.addEventListener('abort', listener);
    Object.freeze(frozen);
    onGC(frozen, { ongc });
  };
  for (let i = 0; i < 10; i++) {
    run();
  }
  await gcUntil('signals collected', () => collected === 30);
});

test('a composite signal does not keep a source that can not be aborted any more', async () => {
  let ref;
  const composite = (() => {
    const signal = transfer(transferableAbortController().signal);
    ref = new WeakRef(signal);
    return AbortSignal.any([signal, AbortSignal.timeout(common.platformTimeout(3_600_000))]);
  })();
  await gcUntil('source collected', () => ref.deref() === undefined);
  assert.strictEqual(composite.aborted, false);
});

test('the worker has exited', async () => {
  const { signal } = transferableAbortController();
  const worker = new Worker('require("worker_threads").parentPort.once("message", () => {})', {
    eval: true,
    workerData: signal,
    transferList: [signal],
  });
  worker.postMessage(signal, [signal]);
  assert.strictEqual(getAbortAlgorithmCount(signal), 2);
  await once(worker, 'exit');
  await gcUntil('ports closed', () => getAbortAlgorithmCount(signal) === 0);
});

test('observed signals are still aborted after gc', async () => {
  const controller = transferableAbortController();
  const { promise, resolve } = Promise.withResolvers();
  const reasons = [];
  const listener = common.mustCall((event) => {
    reasons.push(event.target.reason);
    if (reasons.length === 3) resolve();
  }, 3);
  (() => {
    // Not used, so only the ports of this transfer are closed.
    transfer(controller.signal);
    transfer(controller.signal).addEventListener('abort', listener);
    // The port of the first source is closed before the second one is aborted.
    AbortSignal.any([transfer(transferableAbortController().signal), transfer(controller.signal)])
      .addEventListener('abort', listener);
    // Transferred twice.
    transfer(transferableAbortSignal(transfer(controller.signal))).addEventListener('abort', listener);
  })();
  await collectGarbage();
  assert.strictEqual(getAbortAlgorithmCount(controller.signal), 3);
  controller.abort('reason');
  await promise;
  assert.deepStrictEqual(reasons, ['reason', 'reason', 'reason']);
});

test('weakly observed signals are still aborted after gc', async () => {
  const controller = transferableAbortController();
  const target = new EventTarget();
  const resource = {};
  let promise;
  (() => {
    target.addEventListener('foo', () => {}, { signal: transfer(controller.signal) });
    // The port of the first source is closed before the second one is aborted.
    const signal = AbortSignal.any([transfer(transferableAbortController().signal), transfer(controller.signal)]);
    target.addEventListener('foo', () => {}, { signal });
    promise = aborted(transfer(controller.signal), resource);
    // The original signal is only observed weakly, and the received one is not used.
    const original = transferableAbortSignal(AbortSignal.any([controller.signal]));
    target.addEventListener('foo', () => {}, { signal: original });
    transfer(original);
  })();
  await collectGarbage();
  assert.strictEqual(getAbortAlgorithmCount(controller.signal), 3);
  controller.abort();
  await promise;
  assert.strictEqual(getEventListeners(target, 'foo').length, 0);
  assert.ok(resource);
});

test('signals are still aborted by a source that is collected', async () => {
  const emitter = new EventEmitter();
  const target = new EventTarget();
  // This only forwards the events of the emitter, which doesn't reference it.
  const source = () => ({
    aborted: false,
    addEventListener: (type, listener) => emitter.on(type, listener),
    removeEventListener: (type, listener) => emitter.off(type, listener),
  });
  const signal = AbortSignal.any([source(), new AbortController().signal]);
  target.addEventListener('foo', () => {}, { signal });
  await collectGarbage();
  emitter.emit('abort');
  assert.strictEqual(signal.aborted, true);
  assert.strictEqual(getEventListeners(target, 'foo').length, 0);
});

test('frozen signals can be received', async () => {
  const controller = transferableAbortController();
  const signal = Object.freeze(transfer(controller.signal));
  const composite = Object.freeze(AbortSignal.any([transfer(transferableAbortController().signal)]));
  const promise = assert.rejects(setTimeout(2 ** 30, null, { signal }), { name: 'AbortError' });
  controller.abort();
  await promise;
  await collectGarbage();
  assert.strictEqual(composite.aborted, false);
});

test('weakly observed timeout signals are kept with their observer', async () => {
  let target = new EventTarget();
  let resource = {};
  const refs = (() => {
    const signals = [1, 2].map(() => AbortSignal.timeout(common.platformTimeout(3_600_000)));
    target.addEventListener('foo', common.mustNotCall(), { signal: signals[0] });
    aborted(signals[1], resource);
    return signals.map((signal) => new WeakRef(signal));
  })();
  const countSignals = () => refs.filter((ref) => ref.deref() !== undefined).length;
  await collectGarbage();
  assert.strictEqual(countSignals(), 2);
  // They are released with the event target and the resource.
  target = resource = undefined;
  await gcUntil('signals collected', () => countSignals() === 0);
});

test('the original signal is not used and the received signal is observed', async () => {
  let collected = 0;
  const ongc = () => { collected++; };
  const listener = common.mustNotCall();
  const target = new EventTarget();
  await (async () => {
    const received = transfer(transferableAbortController().signal);
    const composite = AbortSignal.any([transfer(transferableAbortController().signal)]);
    onGC(composite, { ongc });
    for (const signal of [
      transfer(transferableAbortController().signal),
      AbortSignal.any([transfer(transferableAbortController().signal)]),
      AbortSignal.any([new AbortController().signal]),
    ]) {
      target.addEventListener('foo', () => {}, { signal });
      onGC(signal, { ongc });
    }
    // The ports are closed before the 'abort' listeners are added.
    await collectGarbage();
    received.addEventListener('abort', listener);
    composite.addEventListener('abort', listener);
    onGC(received, { ongc });
  })();
  await gcUntil('signals collected', () => collected === 5);
  assert.ok(target);
});
