'use strict';

// When the primary disconnects a worker that has not accepted a connection yet,
// other connections should be sent to another worker or closed.

const common = require('../common');
const assert = require('assert');
const cluster = require('cluster');
const { once } = require('events');
const net = require('net');

cluster.schedulingPolicy = cluster.SCHED_RR;

if (cluster.isWorker) {
  // The workers share both ports.
  const listener = (socket) => socket.end('ok');
  net.createServer(listener).listen(0, '127.0.0.1', () => {
    net.createServer(listener).listen(0, '127.0.0.1');
  });
  process.on('message', (ms) => common.sleepSync(ms));
  return;
}

const countSockets = () => process.getActiveResourcesInfo().filter((name) => name === 'TCPSocketWrap').length;

async function fork() {
  const worker = cluster.fork();
  const [{ port: port1 }] = await once(worker, 'listening');
  const [{ port: port2 }] = await once(worker, 'listening');
  return { worker, port1, port2 };
}

async function testNewConnection() {
  const { worker, port1, port2 } = await fork();
  const { worker: otherWorker } = await fork();

  // The end of the channel causes an error, because disconnect() was already
  // called.
  worker.on('error', () => {});
  worker.send(60_000);
  const client1 = net.connect(port1, '127.0.0.1').setEncoding('utf8');
  const response1 = client1.toArray();
  while (countSockets() < 2) await new Promise(setImmediate);

  // The worker has not received the connection, so the channel stays open.
  worker.process.disconnect();
  const client2 = net.connect(port2, '127.0.0.1').setEncoding('utf8');
  assert.deepStrictEqual(await client2.toArray(), ['ok']);

  worker.process.kill('SIGKILL');
  assert.deepStrictEqual(await response1, ['ok']);
  otherWorker.disconnect();
  await once(otherWorker, 'exit');
}

async function testQueuedConnection() {
  const { worker, port1 } = await fork();
  worker.send(200);
  const clients = [1, 2].map(() => net.connect(port1, '127.0.0.1').setEncoding('utf8').toArray());
  // The first connection is sent to the worker, the second one is queued.
  while (countSockets() < 4) await new Promise(setImmediate);
  worker.process.disconnect();
  // Read all answers of the worker together.
  common.sleepSync(400);
  await Promise.all(clients);
}

async function testDisconnectInExitListener() {
  const { worker, port1 } = await fork();
  const { worker: otherWorker } = await fork();
  worker.send(60_000);
  const response = net.connect(port1, '127.0.0.1').setEncoding('utf8').toArray();
  while (countSockets() < 2) await new Promise(setImmediate);

  worker.on('exit', common.mustCall(() => {
    // Some platforms can report the exit before the end of the channel.
    if (worker.isConnected()) return worker.once('disconnect', () => otherWorker.disconnect());
    // The callback has to wait for the other worker.
    cluster.disconnect(common.mustCall(() => assert(otherWorker.isDead())));
  }));
  worker.process.kill('SIGKILL');
  assert.deepStrictEqual(await response, ['ok']);
}

(async () => {
  await testNewConnection();
  await testQueuedConnection();
  await testDisconnectInExitListener();
})().then(common.mustCall());
