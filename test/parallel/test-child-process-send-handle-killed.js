'use strict';

// A socket that was sent to a child process should be closed when the child is
// killed before it received the socket, and 'disconnect' should be emitted.

const common = require('../common');

if (common.isWindows)
  common.skip('the child is stopped with SIGSTOP');

const assert = require('assert');
const { fork } = require('child_process');
const { once } = require('events');
const net = require('net');

if (process.argv[2] === 'child') {
  process.on('message', () => {});
  process.send('ready');
  return;
}

const getSockets = () => process.getActiveResourcesInfo().filter((name) => name === 'TCPSocketWrap').length;

async function test(server, { disconnect }) {
  const child = fork(__filename, ['child']);
  await once(child, 'message');
  child.kill('SIGSTOP');

  const client = net.connect(server.address().port, '127.0.0.1');
  client.on('error', () => {});
  client.resume();
  const closed = once(client, 'close');
  const [socket] = await once(server, 'connection');

  child.send('socket', socket);
  child.send('queued');
  if (disconnect) child.disconnect();
  const disconnected = once(child, 'disconnect');
  child.kill('SIGKILL');
  await disconnected;
  await closed;
  assert.strictEqual(child.channel, null);
  assert.strictEqual(getSockets(), 0);
}

(async () => {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  await test(server, { disconnect: false });
  await test(server, { disconnect: true });
  server.close();
})().then(common.mustCall());
