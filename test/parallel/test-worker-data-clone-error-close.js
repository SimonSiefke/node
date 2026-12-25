'use strict';

// A worker that can not be started because its data can not be cloned should
// not leave open ports and stdio streams behind.

const common = require('../common');
const assert = require('assert');
const { once } = require('events');
const { setImmediate } = require('timers/promises');
const { Worker, isMainThread } = require('worker_threads');

if (!isMainThread) {
  common.skip('The main thread closes one of the ports, which can take longer');
}

// Message ports are async handles. These ones are unreferenced, so they are not
// listed by process.getActiveResourcesInfo().
function countAsyncHandles() {
  return process.report.getReport().libuv.filter(({ type }) => type === 'async').length;
}

const handlesBefore = countAsyncHandles();
const pipes = [];
process.stdout.on('pipe', (stream) => pipes.push(stream));
process.stderr.on('pipe', (stream) => pipes.push(stream));

assert.throws(() => new Worker('', { eval: true, workerData: () => {} }), {
  name: 'DataCloneError',
});
assert.strictEqual(pipes.length, 2);

Promise.all(pipes.map((stream) => once(stream, 'end'))).then(common.mustCall(() => {
  assert.strictEqual(process.stdout.listenerCount('unpipe'), 0);
  assert.strictEqual(process.stderr.listenerCount('unpipe'), 0);
}));

(async () => {
  // The other side of a closed port is closed in a later event loop iteration.
  // Don't wait for long, garbage collection of the worker would close its port
  // too.
  for (let i = 0; i < 10; i++) {
    await setImmediate();
  }
  assert.strictEqual(countAsyncHandles(), handlesBefore);
})().then(common.mustCall());
