'use strict';

// Dropping the inspector permission must not abort the process when a debugger
// connects afterwards or when the process exits.

const common = require('../common');
common.skipIfInspectorDisabled();

const assert = require('assert');
const { spawn } = require('child_process');
const { once } = require('events');

async function test(code, connect) {
  const child = spawn(process.execPath, [
    '--inspect=127.0.0.1:0',
    '--permission',
    '--allow-inspector',
    '-e',
    `${code}
     process.permission.drop('inspector');
     process.stdin.on('data', () => { process.exitCode = 5; });`,
  ]);
  const exit = once(child, 'exit');

  let stderr = '';
  child.stderr.setEncoding('utf8');
  const url = await new Promise((resolve) => {
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      const match = stderr.match(/ws:\/\/\S+/);
      if (match) resolve(match[0]);
    });
  });

  let socket;
  if (connect) {
    socket = new WebSocket(url);
    socket.addEventListener('message', common.mustNotCall());
    await once(socket, 'open');
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.enable' }));
    // Wait until the process had the chance to handle the message.
    await new Promise((resolve) => {
      setTimeout(resolve, common.platformTimeout(200));
    });
  }
  child.stdin.end('exit');

  const [status, signal] = await exit;
  assert.strictEqual(signal, null, stderr);
  assert.strictEqual(status, 5, stderr);
  socket?.close();
}

(async () => {
  await test('', false);
  await test('', true);
  await test(`
    const { Session } = require('inspector');
    const session = new Session();
    session.connect();
    session.post('Runtime.enable');`, false);
})().then(common.mustCall());
