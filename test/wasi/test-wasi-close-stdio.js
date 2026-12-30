'use strict';

// The WASI application should not close the stdio descriptors of the caller.

const common = require('../common');

if (process.config.variables.node_shared_uvwasi)
  common.skip('the shared uvwasi may close the descriptors');

const assert = require('assert');
const fs = require('fs');
const { WASI } = require('wasi');

const stdin = fs.openSync(__filename);
const stdout = fs.openSync(__filename);
const stderr = fs.openSync(__filename);
const wasi = new WASI({ version: 'preview1', stdin, stdout, stderr, preopens: { '/a': __dirname } });
wasi.finalizeBindings({ exports: {} }, { memory: new WebAssembly.Memory({ initial: 1 }) });

// Close stdin and stdout, and replace stderr like freopen() does.
assert.strictEqual(wasi.wasiImport.fd_close(0), 0);
assert.strictEqual(wasi.wasiImport.fd_close(1), 0);
assert.notStrictEqual(wasi.wasiImport.fd_close(1), 0);
assert.strictEqual(wasi.wasiImport.fd_renumber(3, 2), 0);

// This throws if a descriptor is already closed.
fs.closeSync(stdin);
fs.closeSync(stdout);
fs.closeSync(stderr);
