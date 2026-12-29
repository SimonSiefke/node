'use strict';

// The agent must not remember a host if no socket was created for it.

const common = require('../common');
const assert = require('assert');
const { once } = require('events');
const http = require('http');

const error = new Error('no connection');

(async () => {
  class CallbackAgent extends http.Agent {
    createConnection(options, callback) {
      process.nextTick(callback, error);
    }
  }
  const agent = new CallbackAgent();
  const req = http.get({ host: 'a.invalid', agent });
  req.on('error', common.mustCall((err) => assert.strictEqual(err, error)));
  await new Promise((resolve) => req.on('close', resolve));
  assert.deepStrictEqual(Object.keys(agent.sockets), []);
})().then(common.mustCall());

{
  class ThrowingAgent extends http.Agent {
    createConnection() {
      throw error;
    }
  }
  const agent = new ThrowingAgent();
  assert.throws(() => http.get({ host: 'a.invalid', agent }), error);
  assert.deepStrictEqual(Object.keys(agent.sockets), []);
}

// Requests that wait for a socket of another host.
(async () => {
  const server = http.createServer((req, res) => res.end());
  server.listen(0);
  await once(server, 'listening');
  const { port } = server.address();
  const agent = new http.Agent({ maxTotalSockets: 1 });
  const first = http.get({ port, agent });
  first.on('response', common.mustCall((res) => res.resume()));
  const second = http.get({ port, agent, host: '127.0.0.1' });
  second.on('response', common.mustCall((res) => res.resume()));
  assert.deepStrictEqual(Object.keys(agent.sockets), [agent.getName({ port })]);
  await once(second, 'close');
  server.close();
})().then(common.mustCall());
