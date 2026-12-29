'use strict';

const common = require('../common');
if (!common.hasCrypto) common.skip('missing crypto');

const assert = require('assert');
const fixtures = require('../common/fixtures');
const tls = require('tls');

// The handshake of a TLS socket on top of another TLS socket must finish, even
// if there is an empty write in progress when it starts.

const options = {
  key: fixtures.readKey('agent1-key.pem'),
  cert: fixtures.readKey('agent1-cert.pem'),
};

const server = tls.createServer(options, common.mustCall((outer) => {
  // The ClientHello of the inner socket has already arrived.
  const inner = new tls.TLSSocket(outer, { ...options, isServer: true });
  inner.write('', common.mustSucceed());
  inner.end('ok');
}));

server.listen(0, common.mustCall(() => {
  const outer = tls.connect({
    port: server.address().port,
    rejectUnauthorized: false,
  }, common.mustCall(() => {
    outer.write('');
    const inner = tls.connect({ socket: outer, rejectUnauthorized: false });
    inner.on('data', common.mustCall((data) => {
      assert.strictEqual(data.toString(), 'ok');
    }));
    inner.on('close', common.mustCall(() => server.close()));
  }));
}));
