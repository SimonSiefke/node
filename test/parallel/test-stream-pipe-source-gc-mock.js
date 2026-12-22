// Flags: --expose-gc
'use strict';

// `pipe()` also works with an object that has no `removeListener()`. Removing the
// listeners after the source was collected must not cause an uncaught error. This
// is not a node:test test, because that does not fail for errors after its end.

const common = require('../common');
const { onGC } = require('../common/gc');
const { Readable } = require('stream');
const { setImmediate: tick } = require('timers/promises');

const listeners = [];
const dest = {
  on(name, listener) { listeners.push(listener); },
  once(name, listener) { listeners.push(listener); },
  emit() {},
  write() { return true; },
  end() {},
};

let collected = false;
(() => {
  const src = new Readable({ read() {} });
  src.pipe(dest);
  src.destroy();
  onGC(src, { ongc: common.mustCall(() => { collected = true; }) });
})();

(async () => {
  for (let i = 0; i < 100 && !collected; i++) {
    await tick();
    globalThis.gc();
  }
  // The listeners are removed in a different task.
  for (let i = 0; i < 10; i++)
    await tick();
})().then(common.mustCall());
