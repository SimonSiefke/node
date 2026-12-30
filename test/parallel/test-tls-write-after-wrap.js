'use strict';

const common = require('../common');
if (!common.hasCrypto) common.skip('missing crypto');

const assert = require('assert');
const Countdown = require('../common/countdown');
const fixtures = require('../common/fixtures');
const tls = require('tls');

// Writing to a TLS socket that was passed to another TLS socket must not abort
// the process, even if both of them write at the same time.

const key = fixtures.readKey('agent1-key.pem');
const cert = fixtures.readKey('agent1-cert.pem');

const server = tls.createServer({ key, cert }, (socket) => {
  // Only emitted if the handshake finishes before the connection is closed.
  socket.on('error', () => {});
  socket.resume();
});

function writeDuringHandshake(outer) {
  // Writes the ClientHello.
  const inner = tls.connect({ socket: outer, rejectUnauthorized: false });
  inner.on('error', () => {});
  outer.write('a');
}

function writeEmptyStrings(outer) {
  const inner = new tls.TLSSocket(outer, { isServer: true, key, cert });
  inner.on('error', () => {});
  inner.write('');
  outer.write('');
}

const tests = [
  // The 'secureConnect' event is emitted while the TLS library is on the stack.
  writeDuringHandshake,
  (outer) => setImmediate(writeDuringHandshake, outer),
  (outer) => setImmediate(writeEmptyStrings, outer),
];

const countdown = new Countdown(tests.length, () => server.close());

server.listen(0, common.mustCall(() => {
  for (const test of tests) {
    const outer = tls.connect({
      port: server.address().port,
      rejectUnauthorized: false,
    }, common.mustCall(() => test(outer)));
    outer.on('error', common.mustCall((err) => {
      assert.strictEqual(err.code, 'EBUSY');
    }));
    outer.on('close', common.mustCall(() => countdown.dec()));
  }
}));
