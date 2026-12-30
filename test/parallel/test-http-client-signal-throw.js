'use strict';

// A request whose constructor throws should not keep listening to its signal,
// and should not leave a connection open.

const common = require('../common');
const assert = require('assert');
const http = require('http');
const { Duplex, PassThrough } = require('stream');
const { queryObjects } = require('v8');

const { signal } = new AbortController();

function createAgent(createConnection) {
  return Object.assign(new http.Agent(), { createConnection });
}

for (const [options, error] of [
  [{ method: 'a b' }, { code: 'ERR_INVALID_HTTP_TOKEN' }],
  [{ headers: { 'a b': '1' } }, { code: 'ERR_INVALID_HTTP_TOKEN' }],
  [{ maxHeaderSize: 'a' }, { code: 'ERR_INVALID_ARG_TYPE' }],
  // This option is validated last.
  [{ uniqueHeaders: [1] }, { name: 'TypeError' }],
  [{ agent: createAgent(() => { throw new Error('failed'); }) }, { message: 'failed' }],
]) {
  assert.throws(() => http.request({ host: '127.0.0.1', ...options, signal }), error);
}

// The agent throws after it has assigned the socket, because the socket has no
// setTimeout() method.
for (const keepAlive of [false, true]) {
  const socket = new Duplex({ read() {}, write() {} });
  socket.on('close', common.mustCall());
  const agent = Object.assign(new http.Agent({ keepAlive }), { createConnection: () => socket });
  assert.throws(() => http.request({ agent, timeout: 1000, signal }), { name: 'TypeError' });
}

// The signal is validated before the other options.
assert.throws(() => http.request({ method: 'a b', signal: {} }), { code: 'ERR_INVALID_ARG_TYPE' });

// An object that only looks like a signal is rejected before connecting.
assert.throws(() => http.request({
  agent: createAgent(common.mustNotCall()),
  signal: { aborted: false },
}), { name: 'TypeError' });

setImmediate(common.mustCall(() => {
  assert.strictEqual(queryObjects(http.ClientRequest, { format: 'count' }), 0);
  assert.strictEqual(signal.aborted, false);

  // Without a signal, nobody would handle the error of a destroyed request.
  const socket = new Duplex({ read() {}, write() {} });
  socket.on('close', common.mustNotCall());
  const options = { agent: createAgent(() => socket), timeout: 1000 };
  assert.throws(() => http.request(options), { name: 'TypeError' });

  // The signal is aborted before or while the request is created.
  for (const abortEarly of [true, false]) {
    const controller = new AbortController();
    const agent = new http.Agent();
    agent.addRequest = common.mustCall(function(req, ...args) {
      if (!abortEarly) {
        controller.abort();
      }
      assert.strictEqual(req.destroyed, true);
      Reflect.apply(http.Agent.prototype.addRequest, this, [req, ...args]);
    });
    agent.createConnection = () => new PassThrough();
    if (abortEarly) {
      controller.abort();
    }
    const req = http.request({ agent, signal: controller.signal });
    req.on('error', common.mustCall((err) => {
      assert.strictEqual(err.name, 'AbortError');
    }));
    req.on('close', common.mustCall());
  }
}));
