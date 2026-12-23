// Flags: --expose-gc --disable-warning=ExperimentalWarning --expose-internals
'use strict';

// Modules loaded from a VFS should be garbage collected after it is unmounted,
// also when the modules that loaded them stay loaded.

const common = require('../common');
const { gcUntil } = require('../common/gc');
const assert = require('assert');
const { createRequire } = require('module');
const { pathToFileURL } = require('url');
const vfs = require('node:vfs');
const { getOrInitializeCascadedLoader } = require('internal/modules/esm/loader');

const loaders = {
  'require()': (filename) => require(filename),
  'createRequire()': createRequire(__filename),
  'import()': (filename) => import(pathToFileURL(filename)),
};

(async () => {
  const { loadCache } = getOrInitializeCascadedLoader();
  for (const [name, load] of Object.entries(loaders)) {
    const { length } = module.children;
    const refs = [];
    let size;
    for (let i = 0; i < 10; i++) {
      const fs = vfs.create();
      fs.writeFileSync('/index.js', 'exports.value = {}; require("./dependency.js");');
      fs.writeFileSync('/dependency.js', '');
      const mountPoint = fs.mount();
      size ??= loadCache.size;
      refs.push(new WeakRef((await load(`${mountPoint}/index.js`)).value));
      fs.unmount();
    }
    // The last module can still be referenced from the stack.
    await gcUntil(name, () => refs.filter((ref) => ref.deref()).length <= 1);
    assert.strictEqual(module.children.length, length);
    assert.strictEqual(loadCache.size, size);
  }
})().then(common.mustCall());
