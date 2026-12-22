// Flags: --expose-internals
'use strict';

const common = require('../common');
if (!common.hasCrypto)
  common.skip('missing crypto');
const assert = require('assert');
const http2 = require('http2');
const { kTimeout } = require('internal/timers');

// A stream that is destroyed while it is still open must not keep its timer
// armed: the timer would retain the stream until it fires.
function setTimeoutAndCheck(stream) {
  stream.setTimeout(30_000, common.mustNotCall());
  const timer = stream[kTimeout];
  assert.strictEqual(timer._destroyed, false);
  stream.on('close', common.mustCall(() => {
    assert.strictEqual(timer._destroyed, true);
    assert.strictEqual(stream.timeout, 0);
  }));
}

function test(onStream, onClient) {
  const server = http2.createServer();
  server.on('stream', onStream);
  server.listen(0, common.mustCall(() => {
    const client = http2.connect(`http://localhost:${server.address().port}`);
    client.on('close', common.mustCall(() => server.close()));
    onClient(client);
  }));
}

function respond(stream) {
  stream.on('error', () => {});
  stream.respond({ ':status': 200 });
  stream.write('partial');
}

// The client is destroyed while a request is open.
test(common.mustCall(respond), common.mustCall((client) => {
  const req = client.request();
  setTimeoutAndCheck(req);
  req.on('response', common.mustCall(() => client.destroy()));
}));

// A request is destroyed before the client is connected.
test(common.mustNotCall(), common.mustCall((client) => {
  const req = client.request();
  setTimeoutAndCheck(req);
  req.destroy();
  client.close();
}));

// The server destroys an open stream.
test(common.mustCall((stream) => {
  setTimeoutAndCheck(stream);
  stream.destroy();
}), common.mustCall((client) => {
  const req = client.request();
  req.on('error', () => {});
  req.on('close', common.mustCall(() => client.close()));
  req.resume();
}));

// An 'aborted' listener throws while the stream is being destroyed.
test(common.mustCall(respond), common.mustCall((client) => {
  const error = new Error('aborted listener');
  const req = client.request({ ':method': 'POST' });
  setTimeoutAndCheck(req);
  req.on('aborted', common.mustCall(() => { throw error; }));
  req.on('error', common.mustCall((err) => assert.strictEqual(err, error)));
  req.on('response', common.mustCall(() => client.destroy()));
}));
