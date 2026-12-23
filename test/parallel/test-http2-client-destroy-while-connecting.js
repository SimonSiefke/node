'use strict';

// A session that is destroyed or closed before its socket is connected must
// not wait for the connection.

const common = require('../common');
if (!common.hasCrypto)
  common.skip('missing crypto');

const assert = require('assert');
const http2 = require('http2');
const net = require('net');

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
