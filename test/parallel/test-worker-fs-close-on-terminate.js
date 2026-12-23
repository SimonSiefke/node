'use strict';

// Files and directories must be closed if a worker is terminated while they
// are being opened or closed.

const common = require('../common');
if (!common.isLinux) common.skip('counts descriptors through /proc/self/fd');

const assert = require('assert');
const fs = require('fs');
const { once } = require('events');
const { Worker } = require('worker_threads');

const file = JSON.stringify(__filename);
const directory = JSON.stringify(__dirname);

const operations = {
  'fs.open and fs.close': `
    const run = () => fs.open(${file}, (err, fd) => fs.close(fd, run));`,
  'fs.promises.open': `
    const run = () => fs.promises.open(${file}).then(() => {});`,
  'FileHandle close': `
    const run = async () => {
      while (true) await (await fs.promises.open(${file})).close();
    };`,
  'fs.opendir': `
    const run = () => fs.opendir(${directory}, () => {});`,
  'Dir close': `
    const run = () => fs.opendir(${directory}, (err, dir) => dir.close(run));`,
};

const countFds = () => fs.readdirSync('/proc/self/fd').length;

(async () => {
  for (const [name, source] of Object.entries(operations)) {
    const before = countFds();
    for (let i = 0; i < 5; i++) {
      const worker = new Worker(`
        const fs = require('fs');
        const { parentPort } = require('worker_threads');
        ${source}
        for (let i = 0; i < 64; i++) run();
        setTimeout(() => parentPort.postMessage('started'), 1);
      `, { eval: true });
      await once(worker, 'message');
      await worker.terminate();
    }
    assert.strictEqual(countFds(), before, name);
  }
})().then(common.mustCall());
