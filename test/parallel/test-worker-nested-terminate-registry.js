'use strict';

// The main thread has to forget nested workers when the worker that started
// them is terminated.

const common = require('../common');
const assert = require('assert');
const { subscribe } = require('diagnostics_channel');
const { once } = require('events');
const { setImmediate } = require('timers/promises');
const { isMainThread, Worker } = require('worker_threads');

if (!isMainThread) {
  common.skip('the registry is only published on the main thread');
}

let threadIds = [];
subscribe('worker_threads.main.registry', (message) => {
  threadIds = message.threadIds;
});

(async () => {
  const worker = new Worker(`
    const { Worker, parentPort } = require('worker_threads');
    const nested = new Worker('setInterval(() => {}, 1000)', { eval: true });
    nested.on('online', () => parentPort.postMessage(nested.threadId));
  `, { eval: true });
  const [nestedThreadId] = await once(worker, 'message');
  assert.deepStrictEqual(threadIds, [worker.threadId, nestedThreadId]);
  await worker.terminate();
  // The port of the nested worker doesn't keep the event loop alive. Run one
  // more iteration, so that the port is closed before the process exits. The
  // first callback can still run in the current iteration.
  await setImmediate();
  await setImmediate();
})().then(common.mustCall());

process.on('exit', () => {
  assert.deepStrictEqual(threadIds, []);
});
