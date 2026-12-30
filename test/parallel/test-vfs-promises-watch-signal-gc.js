// Flags: --expose-gc --disable-warning=ExperimentalWarning
'use strict';

// A closed watcher should not keep listening to its signal.

const common = require('../common');
const { gcUntil } = require('../common/gc');
const vfs = require('node:vfs');

const { signal } = new AbortController();
const myVfs = vfs.create();
myVfs.writeFileSync('/file.txt', 'a');

(async () => {
  let watcher = myVfs.promises.watch('/file.txt', { signal });
  const ref = new WeakRef(watcher);
  await watcher.return();
  watcher = null;

  await gcUntil('closed watcher is collected', () => ref.deref() === undefined);
  // The signal has to outlive the watcher, or both would be collected together.
  signal.throwIfAborted();
})().then(common.mustCall());
