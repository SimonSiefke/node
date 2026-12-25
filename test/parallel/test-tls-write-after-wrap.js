'use strict';

const common = require('../common');
if (!common.hasCrypto) common.skip('missing crypto');

const assert = require('assert');
const fixtures = require('../common/fixtures');
const tls = require('tls');

// Writing to a TLS socket that was passed to another TLS socket must not abort
// the process, even if both of them write at the same time.

const server = tls.createServer({
  key: fixtures.readKey('agent1-key.pem'),
  cert: fixtures.readKey('agent1-cert.pem'),
}, (socket) => {
  // Only emitted if the handshake finishes before the connection is closed.
  socket.on('error', () => {});
  socket.resume();
});

server.listen(0, common.mustCall(() => {
  const outer = tls.connect({
    port: server.address().port,
    rejectUnauthorized: false,
  }, common.mustCall(() => {
    const inner = tls.connect({ socket: outer, rejectUnauthorized: false });
    inner.on('error', () => {});
    inner.on('close', common.mustCall(() => server.close()));
    outer.on('error', common.mustCall((err) => {
      assert.strictEqual(err.code, 'EBUSY');
    }));
    outer.write('a'.repeat(100_000));
  }));
}));
