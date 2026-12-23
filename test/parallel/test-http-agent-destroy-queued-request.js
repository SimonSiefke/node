'use strict';

// A request that is destroyed while it waits for a free socket must leave the
// queue of the agent right away, and must not wait for a socket to emit 'close'.

const common = require('../common');
const assert = require('assert');
const { AsyncLocalStorage } = require('async_hooks');
const { once } = require('events');
const http = require('http');
const { setImmediate } = require('timers/promises');

const storage = new AsyncLocalStorage();

async function listen(server) {
  server.listen(0);
  await once(server, 'listening');
  return server.address().port;
}

// Creates sockets when the test asks for it.
class SlowAgent extends http.Agent {
  pending = [];
  createConnection(options, callback) {
    this.lastOptions = options;
    this.pending.push((err) => {
      callback(err, err ? undefined : super.createConnection(options));
    });
  }
  async connect(options) {
    const req = http.get({ ...options, agent: this, path: '/first' });
    req.on('error', () => {});
    this.pending.shift()();
    await once(req, 'socket');
    return req;
  }
}

async function destroyAndWait(req) {
  const closed = new Promise((resolve) => req.on('close', resolve));
  req.destroy();
  await closed;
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
  await destroyAndWait(first);
  assert.deepStrictEqual(Object.keys(agent.sockets), []);
  server.close();
}

// A socket that can not be created must not block the queue.
async function testCreateConnectionError(agentOptions, slow) {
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
      const socket = super.createConnection(options);
      if (!slow)
        return socket;
      process.nextTick(callback, null, socket);
    }
  }
  const agent = new TestAgent(agentOptions);
  const first = http.get({ port, agent, path: '/first' });
  first.on('error', common.mustCall());
  await once(first, 'socket');

  const failed = http.get({ port, agent });
  const next = http.get({ port, agent });
  const nextResponse = once(next, 'response');
  let retriedResponse;
  failed.on('error', common.mustCall((err) => {
    assert.strictEqual(err.message, 'no connection');
    // Uses the free slot, so the next request has to wait for it.
    retriedResponse = once(http.get({ port, agent }), 'response');
  }));
  first.destroy();
  await new Promise((resolve) => failed.on('close', common.mustCall(resolve)));
  await setImmediate();
  assert.strictEqual(calls, 3);

  (await retriedResponse)[0].resume();
  (await nextResponse)[0].resume();
  await once(next, 'close');
  assert.deepStrictEqual(Object.keys(agent.requests), []);
  server.close();
}

// A request can also be destroyed while a socket is created for it.
async function testDestroyWhileConnecting() {
  const server = http.createServer((req, res) => {
    if (req.url !== '/first')
      res.end();
  });
  const port = await listen(server);
  const agent = new SlowAgent({ maxSockets: 1 });
  const first = await agent.connect({ port });

  const destroyed = http.get({ port, agent });
  destroyed.on('error', common.mustCall());
  destroyed.on('socket', common.mustNotCall());
  const last = http.get({ port, agent });
  await destroyAndWait(first);
  assert.strictEqual(agent.pending.length, 1);
  await destroyAndWait(destroyed);

  // The socket is used for the next request.
  agent.pending[0]();
  const [response] = await once(last, 'response');
  response.resume();
  await once(last, 'close');
  assert.deepStrictEqual(Object.keys(agent.requests), []);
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
      process.nextTick(callback, new Error('no connection'));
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

// A socket that is closed for one origin must not lead to more sockets than
// allowed for another one.
async function testMaxSocketsOfOtherOrigin() {
  const server = http.createServer((req, res) => {
    if (req.url !== '/first')
      res.end();
  });
  const port = await listen(server);
  const agent = new SlowAgent({ maxSockets: 1 });
  const first = await agent.connect({ port, host: 'localhost' });
  const other = await agent.connect({ port, host: '127.0.0.1' });
  const connecting = http.get({ port, agent });
  const waiting = [http.get({ port, agent }), http.get({ port, agent })];
  await destroyAndWait(first);
  connecting.on('error', common.mustCall());
  connecting.destroy();
  await destroyAndWait(other);
  assert.strictEqual(agent.pending.length, 1);
  agent.pending[0]();
  for (const req of waiting) {
    const [response] = await once(req, 'response');
    response.resume();
  }
  server.close();
}

// When one origin loses more sockets than it needs, others can use the slots.
async function testMaxTotalSocketsOfOtherOrigin() {
  const server = http.createServer((req, res) => res.end());
  const port = await listen(server);
  const agent = new SlowAgent({ maxTotalSockets: 2 });
  const first = await agent.connect({ port, host: 'localhost' });
  const second = await agent.connect({ port, host: 'localhost' });
  const waiting = [
    http.get({ port, agent }),
    http.get({ port, agent, host: '127.0.0.1' }),
  ];
  await destroyAndWait(first);
  await destroyAndWait(second);
  assert.strictEqual(agent.pending.length, 2);
  agent.pending.forEach((connect) => connect());
  await Promise.all(waiting.map(async (req) => {
    const [response] = await once(req, 'response');
    response.resume();
  }));
  server.close();
}

// A failed connection must not end a request that already has another socket.
async function testOtherSocketFails() {
  const server = http.createServer((req, res) => {
    if (req.url !== '/first')
      res.end();
  });
  const port = await listen(server);
  const agent = new SlowAgent({ maxSockets: 2 });
  const first = await agent.connect({ port });
  const second = await agent.connect({ port });
  const waiting = [http.get({ port, agent }), http.get({ port, agent })];
  const responses = waiting.map((req) => once(req, 'response'));
  await destroyAndWait(first);
  await destroyAndWait(second);
  const [fail, connect] = agent.pending.splice(0);
  connect();
  await once(waiting[0], 'socket');
  fail(new Error('no connection'));
  await setImmediate();
  assert.strictEqual(agent.pending.length, 1);
  agent.pending[0]();
  for (const [response] of await Promise.all(responses))
    response.resume();
  server.close();
}

// A request that is passed on to another agent waits like any other one.
async function testPassedOn() {
  const server = http.createServer((req, res) => {
    if (req.url !== '/first')
      res.end();
  });
  const port = await listen(server);
  const other = new http.Agent({ maxSockets: 1 });
  class PassingAgent extends http.Agent {
    createSocket(req, options, callback) {
      if (req.path === '/first')
        super.createSocket(req, options, callback);
      else
        other.addRequest(req, options);
    }
  }
  const agent = new PassingAgent({ maxSockets: 1 });
  const first = http.get({ port, agent, path: '/first' });
  const second = http.get({ port, agent: other, path: '/first' });
  first.on('error', common.mustCall());
  second.on('error', common.mustCall());
  await Promise.all([once(first, 'socket'), once(second, 'socket')]);
  const passedOn = http.get({ port, agent });
  await destroyAndWait(first);
  await destroyAndWait(second);
  const [response] = await once(passedOn, 'response');
  response.resume();
  server.close();
}

// Most callers send a request again after a promise. It still uses the free
// slot, so the next request has to wait for it.
async function testRetryAfterPromise() {
  const server = http.createServer((req, res) => {
    if (req.url !== '/first')
      res.end();
  });
  const port = await listen(server);
  const agent = new SlowAgent({ maxSockets: 1 });
  const first = await agent.connect({ port });
  const failed = http.get({ port, agent });
  const nextResponse = once(http.get({ port, agent }), 'response');
  await destroyAndWait(first);
  const error = once(failed, 'error');
  agent.pending.shift()(new Error('no connection'));
  await error;
  const retriedResponse = once(http.get({ port, agent }), 'response');
  await setImmediate();
  assert.strictEqual(agent.pending.length, 1);
  agent.pending[0]();
  (await retriedResponse)[0].resume();
  (await nextResponse)[0].resume();
  server.close();
}

// The connection of a request that never waited can fail, too. The next
// waiting request gets its turn then.
async function testNewRequestFails() {
  const server = http.createServer((req, res) => {
    if (req.url !== '/first')
      res.end();
  });
  const port = await listen(server);
  const agent = new SlowAgent({ maxSockets: 1 });
  const first = await agent.connect({ port });
  const failed = [http.get({ port, agent })];
  const lastResponse = once(http.get({ port, agent }), 'response');
  await destroyAndWait(first);
  // Doesn't wait, because no socket is in use.
  failed.push(http.get({ port, agent, timeout: 100_000 }));
  failed.forEach((req) => req.on('error', common.mustCall()));
  for (const fail of agent.pending.splice(0)) {
    assert.strictEqual(agent.pending.length, 0);
    fail(new Error('no connection'));
    await setImmediate();
  }
  assert.strictEqual(agent.pending.length, 1);
  // The timeout belongs to the failed request.
  assert.strictEqual(agent.lastOptions.timeout, undefined);
  agent.pending[0]();
  (await lastResponse)[0].resume();
  server.close();
}

(async () => {
  await testDestroy({ maxSockets: 1 });
  await testDestroy({ maxSockets: 1, keepAlive: true });
  await testDestroy({ maxTotalSockets: 1 });
  await testDestroyAll();
  for (const slow of [false, true]) {
    await testCreateConnectionError({ maxSockets: 1 }, slow);
    await testCreateConnectionError({ maxTotalSockets: 1 }, slow);
  }
  await testDestroyWhileConnecting();
  await testAllSocketsLost(http.Agent);
  await testAllSocketsLost(RemovingAgent);
  await testMaxSocketsOfOtherOrigin();
  await testMaxTotalSocketsOfOtherOrigin();
  await testOtherSocketFails();
  await testRetryAfterPromise();
  await testNewRequestFails();
  await testPassedOn();
})().then(common.mustCall());
