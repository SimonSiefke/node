'use strict';

// A connection that was sent to a worker, but not accepted by it before the
// worker was killed, should be sent to another worker or closed.

const common = require('../common');

if (common.isWindows)
  common.skip('the worker is stopped with SIGSTOP');

const assert = require('assert');
const cluster = require('cluster');
const net = require('net');
const { once } = require('events');

cluster.schedulingPolicy = cluster.SCHED_RR;

if (cluster.isWorker) {
  net.createServer((socket) => socket.end('ok')).listen(+process.env.TEST_PORT, '127.0.0.1');
  return;
}

const getHandles = () => process.getActiveResourcesInfo().filter((name) => name === 'TCPSocketWrap').length;

async function fork(port) {
  const worker = cluster.fork({ TEST_PORT: port });
  const [{ port: actualPort }] = await once(worker, 'listening');
  return { worker, port: actualPort };
}

async function kill(worker) {
  const exited = once(worker, 'exit');
  worker.process.kill('SIGKILL');
  await exited;
}

(async () => {
  // Use a fixed port, so that both workers share it.
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');

  {
    // The only worker is killed.
    const { worker } = await fork(port);
    worker.process.kill('SIGSTOP');
    const client = net.connect(port, '127.0.0.1');
    client.on('error', () => {});
    client.resume();
    const closed = once(client, 'close');
    await once(client, 'connect');
    // Wait until the primary has accepted the connection.
    while (getHandles() < 2) await new Promise(setImmediate);
    await kill(worker);
    await closed;
    assert.strictEqual(getHandles(), 0);
  }

  {
    // Another worker is still running.
    const { worker } = await fork(port);
    worker.process.kill('SIGSTOP');
    const client = net.connect(port, '127.0.0.1');
    client.setEncoding('utf8');
    const response = once(client, 'data');
    await once(client, 'connect');
    while (getHandles() < 2) await new Promise(setImmediate);
    const { worker: otherWorker } = await fork(port);
    await kill(worker);
    assert.deepStrictEqual(await response, ['ok']);
    await once(client, 'close');
    otherWorker.disconnect();
    await once(otherWorker, 'exit');
    assert.strictEqual(getHandles(), 0);
  }
})().then(common.mustCall());
