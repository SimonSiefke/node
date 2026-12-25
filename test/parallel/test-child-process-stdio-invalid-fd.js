'use strict';

require('../common');
const assert = require('assert');
const { spawn, spawnSync } = require('child_process');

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
