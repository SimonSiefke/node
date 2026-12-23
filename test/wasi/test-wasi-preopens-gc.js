// Flags: --expose-gc
'use strict';

// The preopened directories should be closed when a WASI instance is garbage
// collected, but not the stdio descriptors.

const common = require('../common');
const { gcUntil } = require('../common/gc');
const assert = require('assert');
const fs = require('fs');
const { WASI } = require('wasi');

if (common.isWindows)
  common.skip('file descriptors are not assigned in ascending order');

// The lowest unused file descriptor.
const getNextFd = () => {
  const fd = fs.openSync(__filename);
  fs.closeSync(fd);
  return fd;
};

(async () => {
  const stdout = fs.openSync(__filename);
  const nextFd = getNextFd();
  for (let i = 0; i < 20; i++) {
    new WASI({ version: 'preview1', stdout, preopens: { '/a': __dirname, '/b': __dirname } });
    assert.throws(
      () => new WASI({ version: 'preview1', preopens: { '/a': __dirname, '/b': `${__filename}/missing` } }),
      { code: 'UVWASI_ENOTDIR' },
    );
  }
  // The last instance can still be referenced from the stack.
  await gcUntil('preopens', () => getNextFd() <= nextFd + 2);
  fs.fstatSync(stdout);
  fs.closeSync(stdout);
})().then(common.mustCall());
