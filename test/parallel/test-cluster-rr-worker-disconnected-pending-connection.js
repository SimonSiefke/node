'use strict';

// When the primary disconnects a worker that has not accepted a connection yet,
// new connections should be sent to another worker.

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
  process.on('message', () => { while (true); });
  return;
}

const countSockets = () => process.getActiveResourcesInfo().filter((name) => name === 'TCPSocketWrap').length;

async function fork() {
  const worker = cluster.fork();
  const [{ port: port1 }] = await once(worker, 'listening');
  const [{ port: port2 }] = await once(worker, 'listening');
  return { worker, port1, port2 };
}

(async () => {
  const { worker, port1, port2 } = await fork();
  const { worker: otherWorker } = await fork();

  // The channel ends before the worker has received the connection.
  worker.on('error', () => {});
  worker.send('block');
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
})().then(common.mustCall());
