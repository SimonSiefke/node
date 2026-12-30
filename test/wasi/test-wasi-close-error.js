'use strict';

// A descriptor that could not be closed should not be closed again, because the
// same number can be used for another file in the meantime.

const common = require('../common');

if (process.config.variables.node_shared_uvwasi)
  common.skip('the shared uvwasi may close the descriptor again');

const assert = require('assert');
const fs = require('fs');
const { WASI } = require('wasi');

// The preopened directory uses the lowest unused file descriptor.
const fd = fs.openSync(__filename);
fs.closeSync(fd);
const wasi = new WASI({ version: 'preview1', preopens: { '/a': __dirname } });
wasi.finalizeBindings({ exports: {} }, { memory: new WebAssembly.Memory({ initial: 1 }) });
assert.strictEqual(fs.fstatSync(fd).isDirectory(), true);

fs.closeSync(fd);
assert.notStrictEqual(wasi.wasiImport.fd_close(3), 0);

assert.strictEqual(fs.openSync(__filename), fd);
assert.notStrictEqual(wasi.wasiImport.fd_close(3), 0);
// This throws if the descriptor is already closed.
fs.closeSync(fd);
