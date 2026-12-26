'use strict';

// When there are not enough file descriptors to spawn a process, the pipes that
// were already opened should be closed, without affecting other handles.

const common = require('../common');
if (common.isWindows)
  common.skip('no RLIMIT_NOFILE on Windows');

const assert = require('assert');
const { execSync, spawn } = require('child_process');
const dgram = require('dgram');
const fs = require('fs');

if (process.argv[2] !== 'child') {
  const [cmd, opts] = common.escapePOSIXShell`ulimit -n 64 && "${process.execPath}" "${__filename}" child`;
  execSync(cmd, { ...opts, stdio: 'inherit' });
  return;
}

function openAll() {
  const fds = [];
  try {
    while (true) fds.push(fs.openSync(__filename));
  } catch (err) {
    if (err.code !== 'EMFILE') throw err;
  }
  return fds;
}

function closeAll(fds) {
  for (const fd of fds) fs.closeSync(fd);
}

// Leave only a few descriptors free, which is enough for some of the pipes.
function spawnWithFreeDescriptors(free) {
  const fds = openAll();
  closeAll(fds.splice(0, free));
  const child = spawn(process.execPath, ['--version']);
  closeAll(fds);
  // Another handle that is created before the process handle is closed.
  const socket = dgram.createSocket('udp4');
  return new Promise((resolve) => {
    // With 6 free descriptors, the process can start when libuv uses
    // posix_spawn(), which only needs the descriptors of the three pipes.
    child.on('error', common.mustCallAtLeast((err) => {
      assert.strictEqual(err.code, 'EMFILE');
    }, 0));
    child.on('close', () => setImmediate(() => socket.close(() => setImmediate(resolve))));
  });
}

(async () => {
  // Some descriptors are opened once, when the first process is spawned.
  await new Promise((resolve) => {
    spawn(process.execPath, ['--version']).on('close', resolve);
  });

  let fds = openAll();
  closeAll(fds);
  const available = fds.length;

  for (const free of [2, 4, 6, 7]) {
    await spawnWithFreeDescriptors(free);
    // This visits all handles, and does not return if their list is broken.
    process.report.getReport();
  }

  fds = openAll();
  closeAll(fds);
  assert.strictEqual(fds.length, available);
})().then(common.mustCall());
