'use strict';

// The main thread has to forget nested workers when the worker that started
// them is terminated.

const common = require('../common');
const assert = require('assert');
const { subscribe } = require('diagnostics_channel');
const { once } = require('events');
const { Worker } = require('worker_threads');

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
})().then(common.mustCall());

process.on('exit', () => {
  assert.deepStrictEqual(threadIds, []);
});
