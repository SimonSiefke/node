'use strict';

// The file must be closed once if the statCheck() callback throws or returns
// false.

const common = require('../common');
if (!common.hasCrypto)
  common.skip('missing crypto');

const assert = require('assert');
const fs = require('fs');
const http2 = require('http2');

const error = new Error('statCheck failed');
process.once('uncaughtException', common.mustCall((err) => {
  assert.strictEqual(err, error);
}));

const fds = [];
const { open, close } = fs;
fs.open = common.mustCall((path, flags, callback) => {
  open(path, flags, common.mustSucceed((result) => {
    fds.push(result);
    callback(null, result);
  }));
}, 2);
fs.close = common.mustCall((closed, callback) => {
  assert.strictEqual(closed, fds.shift());
  close(closed, callback);
}, 2);

const server = http2.createServer();
server.on('stream', common.mustCall((stream, headers) => {
  stream.on('error', common.mustNotCall());
  stream.respondWithFile(__filename, {}, {
    statCheck: common.mustCall(() => {
      setImmediate(() => stream.close());
      if (headers[':path'] === '/throw')
        throw error;
      return false;
    }),
  });
}, 2));

server.listen(0, common.mustCall(async () => {
  const client = http2.connect(`http://localhost:${server.address().port}`);
  for (const path of ['/throw', '/false']) {
    const req = client.request({ ':path': path });
    // The stream is closed without a response.
    req.on('error', () => {});
    req.resume();
    await new Promise((resolve) => req.on('close', resolve));
  }
  client.close();
  server.close();
}));
