// Flags: --expose-gc --no-warnings
'use strict';

// The descriptors that a WASI instance has opened should be closed when it is
// garbage collected or can not be created, but not the stdio descriptors.

const common = require('../common');

if (process.config.variables.node_shared_uvwasi)
  common.skip('the shared uvwasi may not close the descriptors');

const { gcUntil } = require('../common/gc');
const fixtures = require('../common/fixtures');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { WASI } = require('wasi');

const wasm = new WebAssembly.Module(fs.readFileSync(path.join(__dirname, 'wasm', 'read_file.wasm')));

// The two lowest unused file descriptors.
const getNextFds = () => {
  const fds = [fs.openSync(__filename), fs.openSync(__filename)];
  fds.forEach((fd) => fs.closeSync(fd));
  return fds.join();
};

(async () => {
  const stdin = fs.openSync(__filename);
  const nextFds = getNextFds();

  for (const [name, code] of [['missing', 'UVWASI_ENOENT'], [path.basename(__filename), 'UVWASI_ENOTDIR']]) {
    assert.throws(
      () => new WASI({ version: 'preview1', preopens: { '/a': __dirname, '/b': path.join(__dirname, name) } }),
      { code },
    );
    assert.strictEqual(getNextFds(), nextFds);
  }

  // The application opens a file and does not close it. The last instance can
  // still be referenced from the stack, so at least two are needed.
  for (let i = 0; i < 3; i++) {
    const wasi = new WASI({ version: 'preview1', stdin, preopens: { '/sandbox': fixtures.path('wasi') } });
    wasi.start(new WebAssembly.Instance(wasm, wasi.getImportObject()));
  }
  assert.notStrictEqual(getNextFds(), nextFds);
  await gcUntil('descriptors', () => getNextFds() === nextFds);
  // This throws if the descriptor is already closed.
  fs.closeSync(stdin);
})().then(common.mustCall());
