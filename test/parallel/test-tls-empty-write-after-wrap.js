'use strict';

const common = require('../common');
if (!common.hasCrypto) common.skip('missing crypto');

const fixtures = require('../common/fixtures');
const net = require('net');
const tls = require('tls');

// An empty write has nothing to send. It must finish after the writes from
// before the socket was wrapped, and not wait for the handshake. Otherwise the
// socket stays open if the client leaves without a handshake.

const server = net.createServer(common.mustCall((raw) => {
  // The write must still be active when the socket is wrapped.
  raw.cork();
  raw.write('a');
  const socket = new tls.TLSSocket(raw, {
    isServer: true,
    key: fixtures.readKey('agent1-key.pem'),
    cert: fixtures.readKey('agent1-cert.pem'),
  });
  socket.write('', common.mustSucceed());
  socket.on('error', common.mustNotCall());
  socket.on('close', common.mustCall(() => server.close()));
  socket.resume();
  setImmediate(() => raw.uncork());
}));

server.listen(0, common.mustCall(() => {
  const client = net.connect(server.address().port);
  client.on('data', common.mustCall(() => client.end()));
}));

// If the socket is destroyed before these writes are done, nothing else
// finishes the empty write. It must fail then, so that its callback is called.
{
  const server = net.createServer(common.mustCall((raw) => {
    raw.cork();
    raw.write('a');
    const socket = new tls.TLSSocket(raw, { isServer: true });
    socket.write('', common.expectsError({ code: 'ECANCELED' }));
    socket.destroy();
    server.close();
  }));

  server.listen(0, common.mustCall(() => {
    net.connect(server.address().port).resume();
  }));
}
