'use strict';

// Files and directories must be closed if a worker is terminated while they
// are being opened or closed.

const common = require('../common');
if (!common.isLinux) common.skip('counts descriptors through /proc/self/fd');

const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const { once } = require('events');
const { Worker } = require('worker_threads');
const tmpdir = require('../common/tmpdir');

tmpdir.refresh();
const fifo = tmpdir.resolve('fifo');
execFileSync('mkfifo', [fifo]);

// The thread pool has 4 threads unless UV_THREADPOOL_SIZE is set.
const threadPoolSize = Number(process.env.UV_THREADPOOL_SIZE) || 4;

// Only counts the file and directory that the workers open. Other descriptors,
// for example of process.stdout, can be opened at any time.
const countFds = () => fs.readdirSync('/proc/self/fd').filter((fd) => {
  try {
    const target = fs.readlinkSync(`/proc/self/fd/${fd}`);
    return target === __filename || target === __dirname;
  } catch {
    return false;  // The descriptor that readdirSync() used itself.
  }
}).length;

const startWorker = (source) => new Worker(`
  const fs = require('fs');
  const { parentPort, workerData } = require('worker_threads');
  const { file, directory } = workerData;
  (async () => { ${source} })();
`, { eval: true, workerData: { file: __filename, directory: __dirname } });

// A close request that is still waiting for a thread is canceled when the
// worker is terminated.
async function testClose(name, open, close) {
  const worker = startWorker(`
    const item = ${open};
    parentPort.once('message', () => {
      ${close};
      parentPort.postMessage('closing');
    });
    parentPort.postMessage('opened');
  `);
  await once(worker, 'message');
  assert.strictEqual(countFds(), 1);

  // Opening a FIFO waits for a writer, so this keeps all threads busy.
  const readers = [];
  for (let i = 0; i < threadPoolSize; i++) {
    readers.push(fs.promises.open(fifo, 'r'));
  }
  try {
    worker.postMessage('close');
    await once(worker, 'message');
    await worker.terminate();
    assert.strictEqual(countFds(), 0, name);
  } finally {
    // Otherwise, the process would not exit after an error.
    const writer = fs.openSync(fifo, 'w');
    for (const reader of await Promise.all(readers)) await reader.close();
    fs.closeSync(writer);
  }
}

// Nothing receives a file or directory that is opened while the worker is
// being terminated.
async function testOpen(name, open) {
  const worker = startWorker(`
    ${open};
    parentPort.postMessage('opening');
    while (true);
  `);
  await once(worker, 'message');
  while (countFds() === 0);
  await worker.terminate();
  assert.strictEqual(countFds(), 0, name);
}

(async () => {
  await testClose('fs.close', 'fs.openSync(file)', 'fs.close(item, () => {})');
  await testClose('FileHandle close', 'await fs.promises.open(file)', 'item.close()');
  await testClose('Dir close', 'fs.opendirSync(directory)', 'item.close(() => {})');
  await testOpen('fs.promises.open', 'fs.promises.open(file)');
  await testOpen('fs.opendir', 'fs.opendir(directory, () => {})');
})().then(common.mustCall());
