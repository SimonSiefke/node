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
    while (true) {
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

// Returns a client whose connection was sent to `worker`, but not accepted by it.
async function connect(worker, port) {
  worker.send('block');
  const client = net.connect(port, '127.0.0.1');
  await once(client, 'connect');
  while (countSockets() < 2) await new Promise(setImmediate);
  return client;
}

async function kill(worker, exitFirst) {
  const exited = once(worker, 'exit');
  // When there are unread messages, the exit is reported before the end of the channel.
  if (exitFirst) common.sleepSync(20);
  worker.process.kill('SIGKILL');
  if (exitFirst) common.sleepSync(100);
  await exited;
}

async function test(exitFirst) {
  {
    // The only worker is killed.
    const { worker, port } = await fork();
    const client = await connect(worker, port);
    client.resume();
    const closed = once(client, 'close');
    await kill(worker, exitFirst);
    await closed;
  }

  {
    // Another worker is still running.
    const { worker, port } = await fork();
    const client = await connect(worker, port);
    const response = client.setEncoding('utf8').toArray();
    const { worker: otherWorker } = await fork();
    await kill(worker, exitFirst);
    assert.deepStrictEqual(await response, ['ok']);
    otherWorker.disconnect();
    await once(otherWorker, 'exit');
  }

  assert.deepStrictEqual(Object.keys(cluster.workers), []);
  assert.strictEqual(countSockets(), 0);
}

(async () => {
  await test(false);
  await test(true);
})().then(common.mustCall());
