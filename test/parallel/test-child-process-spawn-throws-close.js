'use strict';

// spawn() should not leave open pipes behind when it throws.

require('../common');
const assert = require('assert');
const { spawn } = require('child_process');

const countPipes = () =>
  process.getActiveResourcesInfo().filter((type) => type === 'PipeWrap').length;
const before = countPipes();

for (const options of [
  { serialization: 'invalid' },
  { stdio: ['pipe', 'overlapped', 'invalid'] },
  { stdio: ['pipe', 'ipc', 'ipc'] },
  { stdio: ['pipe', 'pipe', {}] },
  // An error of the operating system.
  { stdio: ['pipe', 'overlapped', 999] },
]) {
  assert.throws(() => spawn(process.execPath, options), Error);
}

process.on('exit', () => {
  assert.strictEqual(countPipes(), before);
});
