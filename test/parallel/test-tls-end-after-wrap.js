'use strict';

const common = require('../common');
if (!common.hasCrypto) common.skip('missing crypto');

const Countdown = require('../common/countdown');
const fixtures = require('../common/fixtures');
const tls = require('tls');

// Ending or destroying a TLS socket and a TLS socket on top of it at the same
// time must not crash the process.

const key = fixtures.readKey('agent1-key.pem');
const cert = fixtures.readKey('agent1-cert.pem');

const server = tls.createServer({ key, cert }, (socket) => {
  // Only emitted if the handshake finishes before the connection is closed.
  socket.on('error', () => {});
  socket.resume();
});

const tests = [
  (outer) => {
    const inner = tls.connect({ socket: outer, rejectUnauthorized: false });
    inner.on('error', () => {});
    inner.end();
    outer.end();
  },
  common.mustCall((outer) => {
    outer.write('a');
    const inner = new tls.TLSSocket(outer, { isServer: true, key, cert });
    // The outer socket is busy, so this write is finished later.
    inner.write('', common.mustCall());
    outer.destroy();
    inner.destroy();
  }),
];

const countdown = new Countdown(tests.length, () => server.close());

server.listen(0, common.mustCall(() => {
  for (const test of tests) {
    // The 'secureConnect' event is emitted while the TLS library is on the stack.
    const outer = tls.connect({
      port: server.address().port,
      rejectUnauthorized: false,
    }, common.mustCall(() => test(outer)));
    outer.on('close', common.mustCall(() => countdown.dec()));
  }
}));
