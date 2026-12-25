'use strict';

// connect() should not leave an open handle behind when it throws, because the
// socket is not returned to the caller.

require('../common');
const assert = require('assert');
const net = require('net');

const host = '127.0.0.1';
for (const options of [
  { host, port: 99999 },
  { host, port: 1, localAddress: 'a' },
  { host: 'localhost', port: 1, lookup: 1 },
  { host: 'localhost', port: 1, lookup() { throw new Error('failed'); } },
]) {
  assert.throws(() => net.connect(options), Error);
}

process.on('exit', () => {
  assert(!process.getActiveResourcesInfo().includes('TCPSocketWrap'));
});
