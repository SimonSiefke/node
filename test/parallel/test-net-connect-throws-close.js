'use strict';

// connect() should not leave an open handle behind when it throws, because the
// socket is not returned to the caller.

require('../common');
const assert = require('assert');
const net = require('net');

const host = '127.0.0.1';
for (const [options, error] of [
  [{ host, port: 99999 }, { code: 'ERR_SOCKET_BAD_PORT' }],
  [{ host, port: 1, localAddress: 'a' }, { code: 'ERR_INVALID_IP_ADDRESS' }],
  [{ host: 'localhost', port: 1, lookup: 1 }, { code: 'ERR_INVALID_ARG_TYPE' }],
  [{ host: 'localhost', port: 1, lookup() { throw new Error('failed'); } }, { message: 'failed' }],
  // The socket has a handle before connect() is called.
  [{ host, port: 1, handle: new net.BoundSocket({ host }), timeout: -1 }, { code: 'ERR_OUT_OF_RANGE' }],
]) {
  assert.throws(() => net.connect(options), error);
}

process.on('exit', () => {
  assert(!process.getActiveResourcesInfo().includes('TCPSocketWrap'));
});
