// Flags: --expose-gc
'use strict';

// A ChildProcess whose process was never spawned must not stay in memory.

const common = require('../common');
const assert = require('assert');
const { ChildProcess, spawn } = require('child_process');
const { gcUntil } = require('../common/gc');
const { queryObjects } = require('v8');

const count = () => queryObjects(ChildProcess, { format: 'count' });

(async () => {
  for (let i = 0; i < 20; i++) {
    new ChildProcess();
    assert.throws(() => spawn(process.execPath, { stdio: ['invalid'] }), {
      name: 'TypeError',
    });
    assert.throws(() => spawn(process.execPath, { serialization: 'invalid' }), {
      name: 'TypeError',
    });
  }
  // A few objects can still be on the stack.
  await gcUntil('ChildProcess', () => count() < 5);

  // A process that is running is not affected.
  const { promise, resolve } = Promise.withResolvers();
  // Without pipes, nothing else keeps the ChildProcess in memory.
  (() => {
    spawn(process.execPath, ['-e', 'setTimeout(() => {}, 200)'], { stdio: 'ignore' })
      .on('exit', common.mustCall((code) => resolve(code)));
  })();
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    globalThis.gc();
  }
  assert.strictEqual(await promise, 0);
})().then(common.mustCall());
