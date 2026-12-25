'use strict';

// A request that is destroyed while it waits for a free socket must leave the
// queue of the agent right away, and must not wait for a socket to emit 'close'.

const common = require('../common');
const assert = require('assert');
const { AsyncLocalStorage } = require('async_hooks');
const { once } = require('events');
const http = require('http');
const net = require('net');
const { setImmediate } = require('timers/promises');

const storage = new AsyncLocalStorage();

async function listen(server) {
  server.listen(0);
  await once(server, 'listening');
  return server.address().port;
}

async function testDestroy(agentOptions) {
  // Never responds to the first request.
  const server = http.createServer((req, res) => {
    if (req.url !== '/first')
      res.end();
  });
  const port = await listen(server);
  const agent = new http.Agent(agentOptions);
  const name = agent.getName({ port });

  const first = http.get({ port, agent, path: '/first' });
  await once(first, 'socket');

  const destroyed = http.get({ port, agent });
  destroyed.on('error', common.expectsError({
    code: 'ECONNRESET',
    message: 'socket hang up',
  }));
  destroyed.on('socket', common.mustNotCall());

  const withError = storage.run('context', () => http.get({ port, agent }));
  const error = new Error('stop');
  withError.on('error', common.mustCall((err) => {
    assert.strictEqual(err, error);
    assert.strictEqual(storage.getStore(), 'context');
  }));

  const controller = new AbortController();
  const aborted = http.get({ port, agent, signal: controller.signal });
  aborted.on('error', common.mustCall((err) => {
    assert.strictEqual(err.name, 'AbortError');
  }));

  // Already aborted, so it never waits.
  const alreadyAborted = http.get({ port, agent, signal: AbortSignal.abort() });
  alreadyAborted.on('error', common.mustCall((err) => {
    assert.strictEqual(err.name, 'AbortError');
  }));

  const last = http.get({ port, agent });
  assert.strictEqual(agent.requests[name].length, 4);

  let closed = 0;
  [destroyed, withError, aborted, alreadyAborted].forEach((req) => {
    req.on('close', common.mustCall(() => closed++));
  });
  destroyed.destroy();
  withError.destroy(error);
  controller.abort();
  assert.deepStrictEqual(agent.requests[name], [last]);
  await setImmediate();
  assert.strictEqual(closed, 4);

  // The remaining request still gets a socket.
  first.on('error', common.mustCall());
  first.destroy();
  const [response] = await once(last, 'response');
  response.resume();
  await once(last, 'close');
  assert.deepStrictEqual(Object.keys(agent.requests), []);

  agent.destroy();
  server.close();
}

// All requests can be destroyed in a loop over the queue.
async function testDestroyAll() {
  const server = http.createServer(common.mustNotCall());
  const port = await listen(server);
  const agent = new http.Agent({ maxTotalSockets: 1 });
  const first = http.get({ port, agent });
  first.on('error', common.mustCall());
  for (let i = 0; i < 4; i++) {
    const req = http.get({ port, agent, host: `${i % 2}.invalid` });
    req.on('error', common.mustCall());
  }
  for (const requests of Object.values(agent.requests)) {
    requests.forEach((req) => req.destroy());
  }
  assert.deepStrictEqual(Object.keys(agent.requests), []);
  await once(first, 'socket');
  first.destroy();
  await new Promise((resolve) => first.on('close', resolve));
  assert.deepStrictEqual(Object.keys(agent.sockets), []);
  server.close();
}

// A socket that can not be created must not block the queue.
async function testCreateConnectionError() {
  const server = http.createServer((req, res) => {
    if (req.url !== '/first')
      res.end();
  });
  const port = await listen(server);

  let calls = 0;
  class TestAgent extends http.Agent {
    createConnection(options, callback) {
      if (++calls === 2) {
        process.nextTick(callback, new Error('no connection'));
        return;
      }
      return super.createConnection(options, callback);
    }
  }
  const agent = new TestAgent({ maxSockets: 1 });
  const first = http.get({ port, agent, path: '/first' });
  await once(first, 'socket');

  const failed = http.get({ port, agent });
  failed.on('error', common.mustCall((err) => {
    assert.strictEqual(err.message, 'no connection');
    // Uses the free slot, so the queue has to wait for it.
    const retried = http.get({ port, agent }, common.mustCall((response) => {
      assert.strictEqual(agent.sockets[agent.getName({ port })].length, 1);
      response.resume();
    }));
    retried.on('socket', common.mustCall(() => {
      assert.strictEqual(agent.sockets[agent.getName({ port })].length, 1);
    }));
  }));
  failed.on('close', common.mustCall());
  const next = http.get({ port, agent });

  first.on('error', common.mustCall());
  first.destroy();
  const [response] = await once(next, 'response');
  response.resume();
  await once(next, 'close');
  assert.deepStrictEqual(Object.keys(agent.requests), []);
  assert.strictEqual(calls, 3);

  agent.destroy();
  server.close();
}

// A request can also be destroyed while a socket is created for it.
async function testDestroyWhileConnecting() {
  const server = http.createServer((req, res) => {
    if (req.url !== '/first')
      res.end();
  });
  const port = await listen(server);

  let connect;
  class TestAgent extends http.Agent {
    createConnection(options, callback) {
      connect = () => callback(null, super.createConnection(options));
    }
  }
  const agent = new TestAgent({ maxSockets: 1 });
  const first = http.get({ port, agent, path: '/first' });
  first.on('error', common.mustCall());
  connect();
  await once(first, 'socket');

  const destroyed = http.get({ port, agent });
  destroyed.on('error', common.mustCall());
  destroyed.on('socket', common.mustNotCall());
  const last = http.get({ port, agent });

  connect = undefined;
  first.destroy();
  while (connect === undefined) await setImmediate();
  destroyed.destroy();
  await setImmediate();
  assert.strictEqual(destroyed.closed, true);

  // The socket is used for the next request.
  connect();
  const [response] = await once(last, 'response');
  response.resume();
  await once(last, 'close');
  assert.deepStrictEqual(Object.keys(agent.requests), []);

  agent.destroy();
  server.close();
}

// When all sockets are lost and no new ones can be created, there is only one
// attempt for each waiting request.
async function testAllSocketsLost(Agent) {
  const server = http.createServer(() => {});
  const port = await listen(server);

  let attempts = 0;
  class TestAgent extends Agent {
    createConnection(options, callback) {
      if (server.listening)
        return super.createConnection(options, callback);
      attempts++;
      const socket = net.connect(port);
      socket.on('error', callback);
    }
  }
  const agent = new TestAgent({ maxSockets: 3 });
  const closed = [];
  for (let i = 0; i < 8; i++) {
    const req = http.get({ port, agent });
    req.on('error', common.mustCall());
    closed.push(new Promise((resolve) => {
      req.on('close', common.mustCall(resolve));
    }));
    // The other requests wait for a socket.
    if (i < 3)
      await once(server, 'request');
  }
  server.close();
  server.closeAllConnections();
  await Promise.all(closed);
  assert.deepStrictEqual([attempts, Object.keys(agent.requests)], [5, []]);
}

// Subclasses can remove the failed request from the queue themselves. The agent
// of npm does this.
class RemovingAgent extends http.Agent {
  createSocket(req, options, callback) {
    super.createSocket(req, options, (err, socket) => {
      if (err) {
        const name = this.getName(options);
        this.requests[name] = this.requests[name].filter((r) => r !== req);
        if (this.requests[name].length === 0)
          delete this.requests[name];
      }
      callback(err, socket);
    });
  }
}

(async () => {
  await testDestroy({ maxSockets: 1 });
  await testDestroy({ maxSockets: 1, keepAlive: true });
  await testDestroy({ maxTotalSockets: 1 });
  await testDestroyAll();
  await testCreateConnectionError();
  await testDestroyWhileConnecting();
  await testAllSocketsLost(http.Agent);
  await testAllSocketsLost(RemovingAgent);
})().then(common.mustCall());
