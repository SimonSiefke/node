'use strict';

// A connection that was sent to a worker, but not accepted by it before the
// worker was killed, should be sent to another worker or closed.

const common = require('../common');
const assert = require('assert');
const cluster = require('cluster');
const { once } = require('events');
const net = require('net');

cluster.schedulingPolicy = cluster.SCHED_RR;

if (cluster.isWorker) {
  // The workers share the port.
  net.createServer((socket) => socket.end('ok')).listen(0, '127.0.0.1');
  process.on('message', () => {
    // Block the event loop, but send messages to the primary.
    for (let i = 0; i < 30_000; i++) {
      process.send('busy');
      common.sleepSync(2);
    }
  });
  return;
}

const countSockets = () => process.getActiveResourcesInfo().filter((name) => name === 'TCPSocketWrap').length;

async function fork() {
  const worker = cluster.fork();
  const [{ port }] = await once(worker, 'listening');
  return { worker, port };
}

async function test({ exitFirst, hasOtherWorker, disconnect }) {
  const { worker, port } = await fork();
  worker.on('disconnect', common.mustCall());

  // The connection is sent to the worker, but not accepted, because it is blocked.
  worker.send('block');
  const client = net.connect(port, '127.0.0.1').setEncoding('utf8');
  const response = client.toArray();
  const closed = once(client, 'close');
  while (countSockets() < 2) await new Promise(setImmediate);

  const { worker: otherWorker } = hasOtherWorker ? await fork() : {};
  if (disconnect) cluster.disconnect(common.mustCall());

  // When there are unread messages, the exit is reported before the end of the channel.
  if (exitFirst) common.sleepSync(20);
  worker.process.kill('SIGKILL');
  if (exitFirst) common.sleepSync(100);

  assert.deepStrictEqual(await response, hasOtherWorker ? ['ok'] : []);
  await closed;
  if (hasOtherWorker) {
    otherWorker.disconnect();
    await once(otherWorker, 'exit');
  }
  assert.deepStrictEqual(Object.keys(cluster.workers), []);
  assert.strictEqual(countSockets(), 0);
}

(async () => {
  for (const exitFirst of [false, true]) {
    await test({ exitFirst });
    await test({ exitFirst, hasOtherWorker: true });
    await test({ exitFirst, disconnect: true });
  }
})().then(common.mustCall());
