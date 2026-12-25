'use strict';

const common = require('../common');
const assert = require('assert');
const { once } = require('events');
const { text } = require('stream/consumers');
const { Worker } = require('worker_threads');

// The snapshot of a worker must stay readable after the worker has exited.

async function getSnapshotOfExitedWorker() {
  const worker = new Worker('setInterval(() => {}, 1000);', { eval: true });
  await once(worker, 'online');
  const stream = await worker.getHeapSnapshot();
  await worker.terminate();
  return stream;
}

async function testRead() {
  const stream = await getSnapshotOfExitedWorker();
  const { snapshot, nodes, strings } = JSON.parse(await text(stream));
  assert.ok(snapshot.node_count > 0);
  assert.strictEqual(nodes.length,
                     snapshot.node_count * snapshot.meta.node_fields.length);
  assert.ok(strings.length > 0);
}

async function testDestroy() {
  const stream = await getSnapshotOfExitedWorker();
  stream.destroy();
  await once(stream, 'close');
}

// The parent of the worker is terminated while it is waiting for the snapshot.
async function testNested() {
  const worker = new Worker(`
    const { parentPort, Worker } = require('worker_threads');
    const worker = new Worker('setInterval(() => {}, 1000);', { eval: true });
    worker.on('online', () => {
      worker.getHeapSnapshot();
      parentPort.postMessage('started');
      // Give the nested worker time to take the snapshot.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
      process.exit();
    });
  `, { eval: true });
  await once(worker, 'message');
  await once(worker, 'exit');
}

Promise.all([testRead(), testDestroy(), testNested()])
  .then(common.mustCall());
