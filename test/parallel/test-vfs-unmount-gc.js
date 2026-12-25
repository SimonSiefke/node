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

const createdRequire = createRequire(__filename);
const importFile = (filename, options) => import(pathToFileURL(filename), options);

// Loads a file of the VFS and returns an object that belongs to it.
const loaders = {
  'require()': (dir) => require(`${dir}/index.js`),
  'createRequire()': (dir) => createdRequire(`${dir}/index.js`),
  'import()': async (dir) => (await importFile(`${dir}/index.js`)).default,
  // The second parent is only found in the cache.
  'createRequire(), then require()': (dir) => {
    createdRequire(`${dir}/index.js`);
    return require(`${dir}/index.js`);
  },
  // The second parent is not in the cache.
  'require(), then createRequire()': (dir) => {
    require(`${dir}/index.js`);
    return createdRequire(`${dir}/index.js`);
  },
  'import(), then createRequire()': async (dir) => {
    await importFile(`${dir}/index.js`);
    return createdRequire(`${dir}/index.js`);
  },
  'import(), then require() of JSON': async (dir) => {
    await importFile(`${dir}/data.json`, { with: { type: 'json' } });
    return require(`${dir}/data.json`);
  },
};

(async () => {
  const { loadCache } = getOrInitializeCascadedLoader();
  for (const [name, load] of Object.entries(loaders)) {
    const { length } = module.children;
    const { size } = loadCache;
    const refs = [];
    for (let i = 0; i < 10; i++) {
      const fs = vfs.create();
      fs.writeFileSync('/index.js', 'module.exports = {};');
      fs.writeFileSync('/data.json', '{}');
      const mountPoint = fs.mount();
      refs.push(new WeakRef(await load(mountPoint)));
      fs.unmount();
    }
    // The last module can still be referenced from the stack.
    await gcUntil(name, () => refs.filter((ref) => ref.deref()).length <= 1);
    assert.strictEqual(module.children.length, length);
    assert.strictEqual(loadCache.size, size);
  }

  // A request does not resolve to the file it resolved to in an earlier mount.
  // It comes from a module of the VFS, or from one that stays loaded.
  for (const request of ['index', 'dependency']) {
    const fs = vfs.create();
    fs.writeFileSync('/index.js', 'module.exports = require("./dependency");');
    fs.writeFileSync('/dependency.json', '"json"');
    assert.strictEqual(require(`${fs.mount()}/${request}`), 'json');
    fs.unmount();
    fs.writeFileSync('/dependency.js', 'module.exports = "js";');
    const mountPoint = fs.mount();
    require(`${mountPoint}/dependency.json`);
    assert.strictEqual(require(`${mountPoint}/${request}`), 'js');
    fs.unmount();
  }

  // Modules that did not load a file of the VFS are not changed.
  const { children } = module;
  const fs = vfs.create();
  fs.mount();
  fs.unmount();
  assert.strictEqual(module.children, children);
})().then(common.mustCall());
