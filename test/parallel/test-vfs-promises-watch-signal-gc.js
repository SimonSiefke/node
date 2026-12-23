// Flags: --expose-gc --disable-warning=ExperimentalWarning
'use strict';

// A closed watcher should not keep listening to its signal.

const common = require('../common');
const { onGC } = require('../common/gc');
const vfs = require('node:vfs');

const { signal } = new AbortController();
const myVfs = vfs.create();
myVfs.writeFileSync('/file.txt', 'a');

(async () => {
  let watcher = myVfs.promises.watch('/file.txt', { signal });
  onGC(watcher, { ongc: common.mustCall() });
  await watcher.return();
  watcher = null;

  // Keep the signal alive until the watcher is gone.
  for (let i = 0; i < 5; i++) {
    globalThis.gc();
    await new Promise(setImmediate);
  }
  signal.throwIfAborted();
})().then(common.mustCall());
