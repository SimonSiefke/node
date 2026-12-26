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
  const [cmd, opts] = common.escapePOSIXShell`ulimit -n 64 && exec "${process.execPath}" "${__filename}" child`;
  // If the list of handles is broken, the report never ends.
  execSync(cmd, { ...opts, stdio: 'inherit', timeout: common.platformTimeout(10_000) });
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

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

// Another handle that is created before the process handle is closed should not
// be affected.
async function checkHandles() {
  const socket = dgram.createSocket('udp4');
  // The process handle is closed at the end of the loop iteration.
  await nextTurn();
  await nextTurn();
  await new Promise((resolve) => socket.close(resolve));
  await nextTurn();
  // This visits all handles.
  process.report.getReport();
}

// Leave only a few descriptors free.
async function spawnWithFreeDescriptors(free) {
  const fds = openAll();
  closeAll(fds.splice(0, free));
  const child = spawn(process.execPath, ['--version']);
  closeAll(fds);
  // With 6 free descriptors, the process can start when libuv uses
  // posix_spawn(), which only needs the descriptors of the three pipes.
  child.on('error', common.mustCallAtLeast((err) => {
    assert.strictEqual(err.code, 'EMFILE');
  }, 0));
  const closed = new Promise((resolve) => child.on('close', resolve));
  await checkHandles();
  await closed;
}

(async () => {
  // Some descriptors are opened once, when the first process is spawned.
  await new Promise((resolve) => {
    spawn(process.execPath, ['--version']).on('close', resolve);
  });

  let fds = openAll();
  closeAll(fds);
  const available = fds.length;

  // Not enough for the pipes.
  await spawnWithFreeDescriptors(2);
  // Enough for the pipes, but not to start the process.
  await spawnWithFreeDescriptors(6);

  for (const type of ['pipe', 'overlapped']) {
    assert.throws(() => spawn(process.execPath, { stdio: [type, type, { fd: -1 }] }), { code: 'EINVAL' });
    await checkHandles();
  }

  fds = openAll();
  closeAll(fds);
  assert.strictEqual(fds.length, available);
})().then(common.mustCall());
