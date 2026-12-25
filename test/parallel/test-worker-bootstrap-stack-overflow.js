'use strict';

// If the stack of a worker is too small to create its environment, only the
// worker must fail and not the whole process.

const common = require('../common');
const assert = require('assert');
const { Worker } = require('worker_threads');

const codes = new Set();

async function test(stackSizeMb) {
  const worker = new Worker('', { eval: true, resourceLimits: { stackSizeMb } });
  // The error is optional, because some sizes can be large enough.
  worker.on('error', ({ code }) => codes.add(code));
  await new Promise((resolve) => worker.on('exit', resolve));
}

Promise.all([0.05, 0.1, 0.15, 0.2, 0.3, 0.5].map(test))
  .then(common.mustCall(() => {
    assert.ok(codes.has('ERR_WORKER_INIT_FAILED'), [...codes].join());
  }));
