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

  const last = http.get({ port, agent });
  assert.strictEqual(agent.requests[name].length, 4);

  let closed = 0;
  [destroyed, withError, aborted].forEach((req) => {
    req.on('close', common.mustCall(() => closed++));
  });
  destroyed.destroy();
  withError.destroy(error);
  controller.abort();
  assert.deepStrictEqual(agent.requests[name], [last]);
  await setImmediate();
  assert.strictEqual(closed, 3);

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

(async () => {
  await testDestroy({ maxSockets: 1 });
  await testDestroy({ maxSockets: 1, keepAlive: true });
  await testDestroy({ maxTotalSockets: 1 });
  await testCreateConnectionError();
})().then(common.mustCall());
