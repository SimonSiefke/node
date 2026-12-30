// Flags: --expose-gc --disable-warning=ExperimentalWarning --expose-internals
'use strict';

// Modules loaded from a VFS should be garbage collected after it is unmounted,
// also when the modules that loaded them stay loaded.

const common = require('../common');
const { gcUntil } = require('../common/gc');
const assert = require('assert');
const Module = require('module');
const path = require('path');
const { pathToFileURL } = require('url');
const vfs = require('node:vfs');
const { getOrInitializeCascadedLoader } = require('internal/modules/esm/loader');

const createdRequire = Module.createRequire(__filename);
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
  // The module is only found by its filename.
  'require(), deleted from the cache': (dir) => {
    const result = require(`${dir}/index.js`);
    delete require.cache[require.resolve(`${dir}/index.js`)];
    return result;
  },
};

(async () => {
  const { loadCache } = getOrInitializeCascadedLoader();
  for (const [name, load] of Object.entries(loaders)) {
    const { length } = module.children;
    const { size } = loadCache;
    const refs = [];
    for (let i = 0; i < 2; i++) {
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
    const { length } = module.children;
    // The old result is only used when that file is loaded again.
    createdRequire(`${mountPoint}/dependency.json`);
    require(`${mountPoint}/dependency.json`);
    // A module in the cache also lists modules that were already loaded.
    assert.strictEqual(module.children.length, length + 1);
    assert.strictEqual(require(`${mountPoint}/${request}`), 'js');
    fs.unmount();
  }

  // Other modules stay children, also when they are cached as a file of the VFS.
  module.children.push(module);
  const { children } = module;
  const fs = vfs.create();
  require.cache[path.join(fs.mount(), 'index.js')] = module;
  // They are also still added to a parent that is not in the cache.
  const parent = new Module();
  parent.require(__filename);
  assert.deepStrictEqual(parent.children, [module]);
  fs.unmount();
  assert.strictEqual(module.children, children);
  assert.ok(children.includes(module));
})().then(common.mustCall());
