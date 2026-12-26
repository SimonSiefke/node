// Flags: --permission --allow-fs-read=*
'use strict';

// When the permission model does not allow to spawn a process, the pipes that
// were already created should be closed.

const common = require('../common');
const { isMainThread } = require('worker_threads');

if (!isMainThread)
  common.skip('This test only works on a main thread');

const assert = require('assert');
const { exec, fork, spawn } = require('child_process');

const countPipes = () =>
  process.getActiveResourcesInfo().filter((type) => type === 'PipeWrap').length;
const before = countPipes();

for (const run of [
  () => spawn(process.execPath),
  () => exec('ls'),
  () => fork(__filename),
]) {
  assert.throws(run, { code: 'ERR_ACCESS_DENIED' });
}

process.on('exit', () => {
  assert.strictEqual(countPipes(), before);
});
