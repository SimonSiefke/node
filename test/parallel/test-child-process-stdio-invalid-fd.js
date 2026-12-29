'use strict';

const common = require('../common');
const assert = require('assert');
const { spawn, spawnSync } = require('child_process');

function countPipes() {
  return process.getActiveResourcesInfo()
    .filter((type) => type === 'PipeWrap').length;
}

const pipesBefore = countPipes();

// Numbers that can't be a file descriptor must not abort the process.

for (const fd of [2 ** 31, 2 ** 32, 1.5, NaN, Infinity]) {
  for (const stdio of [[fd], ['pipe', 'pipe', fd], [{ fd }]]) {
    for (const fn of [spawn, spawnSync]) {
      assert.throws(() => fn(process.execPath, ['-v'], { stdio }), {
        name: 'TypeError',
        code: 'ERR_INVALID_ARG_VALUE',
      });
    }
  }
}

// -0 is the file descriptor 0.

for (const stdio of [[-0, 'ignore'], [{ fd: -0 }, 'ignore']]) {
  spawn(process.execPath, ['-v'], { stdio })
    .on('exit', common.mustCall((code) => assert.strictEqual(code, 0)));
}

// The pipes that were created before an invalid value must be closed.

process.on('exit', () => assert.strictEqual(countPipes(), pipesBefore));
