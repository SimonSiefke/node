'use strict';

// A session that is destroyed or closed before its socket is connected must
// not wait for the connection.

const common = require('../common');
if (!common.hasCrypto)
  common.skip('missing crypto');

const assert = require('assert');
const http2 = require('http2');
const net = require('net');
const tls = require('tls');

function connect() {
  // The lookup never finishes, so the socket never connects.
  const socket = net.connect({ host: 'example.org', port: 80, lookup: common.mustCall() });
  socket.on('close', common.mustCall());
  const session = http2.connect('http://example.org', { createConnection: () => socket });
  session.on('connect', common.mustNotCall());
  session.on('close', common.mustCall(() => assert.strictEqual(socket.destroyed, true)));
  return session;
}

{
  const session = connect();
  session.on('error', common.mustNotCall());
  setImmediate(() => session.destroy());
}

{
  const error = new Error('stop');
  const session = connect();
  session.on('error', common.mustCall((err) => assert.strictEqual(err, error)));
  session.socket.on('error', common.mustCall((err) => assert.strictEqual(err, error)));
  setImmediate(() => session.destroy(error));
}

{
  const session = connect();
  session.on('error', common.mustNotCall());
  setImmediate(common.mustCall(() => session.close(common.mustCall())));
}

{
  const session = connect();
  session.on('error', common.mustNotCall());
  const stream = session.request();
  stream.on('error', common.expectsError({ code: 'ERR_HTTP2_STREAM_CANCEL' }));
  stream.on('close', common.mustCall());
  setImmediate(() => session.destroy());
}

// The same for a TLS socket.
{
  const session = http2.connect('https://example.org', { lookup: common.mustCall() });
  session.on('error', common.mustNotCall());
  session.on('close', common.mustCall());
  setImmediate(() => session.destroy());
}

// The session is destroyed right before the socket would connect.
{
  const session = http2.connect('http://127.0.0.1:1');
  session.on('connect', common.mustNotCall());
  session.on('error', common.mustNotCall());
  session.on('close', common.mustCall());
  session.socket.on('connectionAttempt', common.mustCall(() => session.destroy()));
}

// If the connection of the lower socket fails, the TLS socket emits the error
// only once.
{
  const error = new Error('stop');
  const lower = net.connect({ host: 'example.org', port: 443, lookup: common.mustCall() });
  const socket = tls.connect({ socket: lower, ALPNProtocols: ['h2'] });
  socket.on('error', common.mustCall((err) => assert.strictEqual(err, error)));
  socket.on('close', common.mustCall());
  const session = http2.connect('https://example.org', { createConnection: () => socket });
  session.on('error', common.mustCall((err) => assert.strictEqual(err, error)));
  session.on('close', common.mustCall());
  setImmediate(() => lower.destroy(error));
}

// The session also closes if the first address of the lower socket failed.
{
  const addresses = [{ address: '::1', family: 6 }, { address: '127.0.0.1', family: 4 }];
  const lookup = common.mustCall((host, options, callback) => setImmediate(callback, null, addresses));
  const lower = net.connect({ host: 'example.org', port: 1, lookup, autoSelectFamily: true });
  const session = http2.connect('https://example.org', { socket: lower });
  session.on('error', common.mustNotCall());
  session.on('close', common.mustCall());
  let attempts = 0;
  lower.on('connectionAttempt', common.mustCall(() => {
    if (++attempts === 2)
      session.destroy();
  }, 2));
}
