'use strict';

// If the stack of a worker is too small to create its environment, only the
// worker must fail and not the whole process.

const common = require('../common');
const { spawnSyncAndAssert } = require('../common/child_process');

if (common.isDebug) {
  common.skip('V8 checks the stack limit more strictly in debug builds');
}

const script = `
  const { Worker } = require('worker_threads');
  const worker = new Worker('', { eval: true, resourceLimits: { stackSizeMb: 0.1 } });
  worker.on('error', ({ code }) => console.log(code));
  worker.on('exit', (code) => console.log('exit', code > 0));
`;

// The environment is created in a different way without the snapshot.
for (const flags of [[], ['--no-worker-snapshot']]) {
  spawnSyncAndAssert(process.execPath, [...flags, '-e', script], {
    stdout: 'ERR_WORKER_INIT_FAILED\nexit true\n',
  });
}
