'use strict';

// The file must be closed if the statCheck() callback throws.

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

let fd;
const { open, close } = fs;
fs.open = common.mustCall((path, flags, callback) => {
  open(path, flags, common.mustSucceed((result) => {
    fd = result;
    callback(null, result);
  }));
});
fs.close = common.mustCall((closed, callback) => {
  assert.strictEqual(closed, fd);
  close(closed, callback);
});

const server = http2.createServer();
server.on('stream', common.mustCall((stream) => {
  stream.on('error', () => {});
  stream.respondWithFile(__filename, {}, {
    statCheck: common.mustCall(() => {
      setImmediate(() => stream.close());
      throw error;
    }),
  });
}));

server.listen(0, common.mustCall(() => {
  const client = http2.connect(`http://localhost:${server.address().port}`);
  const req = client.request();
  req.on('error', () => {});
  req.resume();
  req.on('close', common.mustCall(() => {
    client.close();
    server.close();
  }));
}));
