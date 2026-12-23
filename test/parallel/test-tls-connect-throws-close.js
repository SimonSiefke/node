'use strict';

// connect() should not leave an open handle behind when it throws, because the
// socket is not returned to the caller.

const common = require('../common');
if (!common.hasCrypto)
  common.skip('missing crypto');

const assert = require('assert');
const tls = require('tls');

for (const options of [
  { port: 99999 },
  { port: 1, localAddress: 'a' },
  { port: 1, servername: 1 },
  { port: 1, session: 1 },
  { port: 1, ALPNProtocols: 1 },
  { port: 1, pskCallback: 1 },
  { port: 1, secureContext: {} },
  { port: 1, highWaterMark: -1 },
  { port: 1, signal: {} },
]) {
  assert.throws(() => tls.connect({ host: '127.0.0.1', ...options }), Error);
}

process.on('exit', () => {
  assert(!process.getActiveResourcesInfo().includes('TCPSocketWrap'));
});
