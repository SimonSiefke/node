// Flags: --expose-gc
'use strict';

// Adding a context for the same name again, for example with a renewed
// certificate, must not keep the previous context alive.

const common = require('../common');
if (!common.hasCrypto)
  common.skip('missing crypto');

const assert = require('assert');
const { once } = require('events');
const fixtures = require('../common/fixtures');
const { gcUntil } = require('../common/gc');
const tls = require('tls');

const load = (name) => ({
  key: fixtures.readKey(`${name}-key.pem`),
  cert: fixtures.readKey(`${name}-cert.pem`),
});

async function getCommonName(server, servername) {
  const socket = tls.connect({
    port: server.address().port,
    servername,
    rejectUnauthorized: false,
  });
  await once(socket, 'secureConnect');
  const { CN } = socket.getPeerCertificate().subject;
  socket.destroy();
  return CN;
}

(async () => {
  const server = tls.createServer(load('agent1'), (socket) => {
    socket.on('error', () => {}).resume();
  });
  server.listen(0);
  await once(server, 'listening');

  let old = 0;
  const registry = new FinalizationRegistry(() => old++);
  for (let i = 0; i < 10; i++) {
    const secureContext = tls.createSecureContext(load('agent2'));
    registry.register(secureContext.context);
    server.addContext(i % 2 ? 'a.example.com' : 'A.example.com', secureContext);
  }
  await gcUntil('old contexts are released', () => old >= 9);
  assert.strictEqual(await getCommonName(server, 'a.example.com'), 'agent2');

  // The most recently added context is used.
  server.addContext('*.example.com', load('agent3'));
  assert.strictEqual(await getCommonName(server, 'a.example.com'), 'agent3');
  server.addContext('a.example.com', load('agent4'));
  assert.strictEqual(await getCommonName(server, 'a.example.com'), 'agent4');
  assert.strictEqual(await getCommonName(server, 'b.example.com'), 'agent3');
  server.addContext('*.example.com', load('agent2'));
  assert.strictEqual(await getCommonName(server, 'a.example.com'), 'agent2');

  server.close();
})().then(common.mustCall());
