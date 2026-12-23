'use strict';

// A worker that can not be started because its data can not be cloned should
// not leave open ports and stdio streams behind.

const common = require('../common');
const assert = require('assert');
const { once } = require('events');
const { Worker } = require('worker_threads');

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

process.on('exit', () => {
  assert(!process.getActiveResourcesInfo().includes('MessagePort'));
});
