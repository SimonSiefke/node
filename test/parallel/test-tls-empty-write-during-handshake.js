'use strict';

const common = require('../common');
if (!common.hasCrypto) common.skip('missing crypto');

const assert = require('assert');
const Countdown = require('../common/countdown');
const fixtures = require('../common/fixtures');
const tls = require('tls');

// The handshake of a TLS socket on top of another TLS socket must finish, even
// if there is an empty write in progress when it starts.

const options = {
  key: fixtures.readKey('agent1-key.pem'),
  cert: fixtures.readKey('agent1-cert.pem'),
};

const server = tls.createServer(options, common.mustCall((outer) => {
  const inner = new tls.TLSSocket(outer, { ...options, isServer: true });
  inner.write('', common.mustSucceed());
  // Don't write anything else before the handshake is done, because that would
  // also send the output that has to wait for the empty write.
  inner.on('data', common.mustCall((data) => inner.end(data)));
}, 2));

const countdown = new Countdown(2, () => server.close());

server.listen(0, common.mustCall(() => {
  // Without an empty write on the client, the ClientHello of the inner socket
  // has already arrived when the server does its empty write.
  for (const emptyWrite of [false, true]) {
    const outer = tls.connect({
      port: server.address().port,
      rejectUnauthorized: false,
    }, common.mustCall(() => {
      if (emptyWrite) outer.write('');
      const inner = tls.connect({ socket: outer, rejectUnauthorized: false });
      inner.write('ok');
      inner.on('data', common.mustCall((data) => {
        assert.strictEqual(data.toString(), 'ok');
      }));
      inner.on('close', common.mustCall(() => countdown.dec()));
    }));
  }
}));
