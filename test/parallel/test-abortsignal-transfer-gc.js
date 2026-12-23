// Flags: --expose-internals --expose-gc
'use strict';

// The message ports that connect a transferred AbortSignal with the original
// one must be closed when one of the signals is not used any more.

const common = require('../common');
const assert = require('assert');
const { once } = require('events');
const { getAbortAlgorithmCount } = require('internal/abort_controller');
const { test } = require('node:test');
const { transferableAbortController, transferableAbortSignal } = require('util');
const { Worker } = require('worker_threads');
const { gcUntil, onGC } = require('../common/gc');

const transfer = (signal) => structuredClone(signal, { transfer: [signal] });

test('the received signal is not used', async () => {
  const { signal } = transferableAbortController();
  for (let i = 0; i < 10; i++) {
    transfer(signal);
  }
  assert.strictEqual(getAbortAlgorithmCount(signal), 10);
  await gcUntil('ports closed', () => getAbortAlgorithmCount(signal) === 0);
});

test('the original signal is not used', async () => {
  let collected = 0;
  const run = () => {
    const signal = transfer(transferableAbortController().signal);
    // This can not happen any more, so it doesn't keep the signal alive.
    signal.addEventListener('abort', common.mustNotCall());
    onGC(signal, { ongc() { collected++; } });
  };
  for (let i = 0; i < 10; i++) {
    run();
  }
  await gcUntil('signals collected', () => collected === 10);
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
    transfer(controller.signal).addEventListener('abort', listener);
    AbortSignal.any([transfer(controller.signal)]).addEventListener('abort', listener);
    // Transferred twice.
    transfer(transferableAbortSignal(transfer(controller.signal))).addEventListener('abort', listener);
  })();
  for (let i = 0; i < 5; i++) {
    globalThis.gc();
    await new Promise(setImmediate);
  }
  controller.abort('reason');
  await promise;
  assert.deepStrictEqual(reasons, ['reason', 'reason', 'reason']);
  assert.strictEqual(getAbortAlgorithmCount(controller.signal), 0);
});
