'use strict';

// The maxHeaderSize property of a server or a request can be replaced with a
// value that isn't a number. It must be ignored and not abort the process.

const common = require('../common');
const assert = require('assert');
const http = require('http');

const values = ['1000', {}, true, 1n, Symbol('size'), null];

async function test(maxHeaderSize) {
  const server = http.createServer(common.mustCall((req, res) => res.end('ok')));
  server.maxHeaderSize = maxHeaderSize;
  await new Promise((resolve) => server.listen(0, resolve));

  const req = http.get({ port: server.address().port, agent: false });
  req.maxHeaderSize = maxHeaderSize;
  const res = await new Promise((resolve, reject) => {
    req.on('response', resolve);
    req.on('error', reject);
  });
  assert.strictEqual(res.statusCode, 200);
  res.resume();
  await new Promise((resolve) => res.on('end', resolve));
  server.close();
}

Promise.all(values.map(test)).then(common.mustCall());
