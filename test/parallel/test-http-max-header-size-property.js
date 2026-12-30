'use strict';

// The maxHeaderSize property of a server or a request can be replaced with a
// value that isn't a number. The default limit must be used in this case, and
// the process must not abort.

const common = require('../common');
const assert = require('assert');
const { once } = require('events');
const http = require('http');

const values = ['1', {}, true, 1n, Symbol('size'), null, NaN];
const tooLarge = 'a'.repeat(http.maxHeaderSize);

async function test(maxHeaderSize) {
  const server = http.createServer(common.mustCall((req, res) => {
    res.setHeader('X-Large', tooLarge);
    res.end();
  }));
  server.maxHeaderSize = maxHeaderSize;
  await once(server.listen(0), 'listening');

  function get(headers) {
    const req = http.get({ port: server.address().port, agent: false, headers });
    req.maxHeaderSize = maxHeaderSize;
    return once(req, 'response');
  }

  // The server rejects a request that exceeds the default limit.
  const [res] = await get({ 'X-Large': tooLarge });
  assert.strictEqual(res.statusCode, 431);
  res.resume();

  // The server accepts a small request, the client rejects the large response.
  await assert.rejects(get(), { code: 'HPE_HEADER_OVERFLOW' });
  server.close();
}

Promise.all(values.map(test)).then(common.mustCall());
