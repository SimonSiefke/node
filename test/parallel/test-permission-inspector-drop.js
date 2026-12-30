'use strict';

// Dropping the inspector permission must not abort the process when inspector
// code runs afterwards without JavaScript on the stack.

const common = require('../common');
common.skipIfInspectorDisabled();

const assert = require('assert');
const { spawn } = require('child_process');
const { once } = require('events');
const { spawnSyncAndExitWithoutError } = require('../common/child_process');

function test(flags, code) {
  spawnSyncAndExitWithoutError(process.execPath, [
    '--permission', '--allow-inspector', ...flags, '-e', code,
  ]);
}

// The inspector is shut down when the process exits.
test(['--inspect=127.0.0.1:0'], "process.permission.drop('inspector');");

// A worker that was created before starts and exits.
test(['--allow-worker'], `
  const { Worker } = require('worker_threads');
  new Worker('', { eval: true });
  process.permission.drop('inspector');`);

// A request to activate the inspector is ignored.
test([], `
  process.permission.drop('inspector');
  process._debugProcess(process.pid);
  setTimeout(() => {
    process.exitCode = require('inspector').url() ? 1 : 0;
  }, 200);`);

// A debugger that connects is ignored.
(async () => {
  const child = spawn(process.execPath, [
    '--inspect=127.0.0.1:0',
    '--permission',
    '--allow-inspector',
    '-e',
    `process.permission.drop('inspector');
     console.log(require('inspector').url());
     process.stdin.resume();`,
  ]);
  const exit = once(child, 'exit');
  child.stderr.pipe(process.stderr);
  child.stdout.setEncoding('utf8');
  const [url] = await once(child.stdout, 'data');

  const socket = new WebSocket(url);
  await once(socket, 'open');
  // This would change the exit code if the debugger was not ignored.
  socket.send(JSON.stringify({
    id: 1,
    method: 'Runtime.evaluate',
    params: { expression: 'process.exitCode = 1' },
  }));
  // The process has received the message when the connection is closed.
  socket.close();
  await once(socket, 'close');
  child.stdin.end();

  const [code, signal] = await exit;
  assert.strictEqual(signal, null);
  assert.strictEqual(code, 0);
})().then(common.mustCall());
