'use strict';

// connect() should not leave an open handle behind when it throws, because the
// socket is not returned to the caller.

const common = require('../common');
if (!common.hasCrypto)
  common.skip('missing crypto');

const assert = require('assert');
const net = require('net');
const tls = require('tls');

for (const [options, error] of [
  [{ port: 99999 }, { code: 'ERR_SOCKET_BAD_PORT' }],
  [{ port: 1, localAddress: 'a' }, { code: 'ERR_INVALID_IP_ADDRESS' }],
  [{ port: 1, servername: 1 }, { code: 'ERR_INVALID_ARG_TYPE' }],
  [{ port: 1, session: 1 }, { code: 'ERR_INVALID_ARG_TYPE' }],
  [{ port: 1, ALPNProtocols: 1 }, { name: 'TypeError' }],
  [{ port: 1, pskCallback: 1 }, { code: 'ERR_INVALID_ARG_TYPE' }],
  [{ port: 1, secureContext: {} }, { code: 'ERR_TLS_INVALID_CONTEXT' }],
  [{ port: 1, highWaterMark: -1 }, { code: 'ERR_INVALID_ARG_VALUE' }],
  [{ port: 1, signal: {} }, { code: 'ERR_INVALID_ARG_TYPE' }],
]) {
  assert.throws(() => tls.connect({ host: '127.0.0.1', ...options }), error);
}

// A socket that belongs to the caller stays open.
const socket = new net.Socket();
assert.throws(() => tls.connect({ socket, servername: 1 }), { code: 'ERR_INVALID_ARG_TYPE' });
assert.strictEqual(socket.destroyed, false);

process.on('exit', () => {
  assert(!process.getActiveResourcesInfo().includes('TCPSocketWrap'));
});
