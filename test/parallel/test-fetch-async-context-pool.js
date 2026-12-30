// Flags: --expose-gc
'use strict';

const common = require('../common');
const assert = require('node:assert/strict');
const { AsyncLocalStorage } = require('node:async_hooks');
const { channel } = require('node:diagnostics_channel');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { setImmediate, setTimeout } = require('node:timers/promises');
const { gcUntil } = require('../common/gc');

const storage = new AsyncLocalStorage();

async function fetchInContext(url) {
  const store = {};
  const size = await storage.run(store, async () => {
    const response = await fetch(url);
    let size = 0;
    // Read slower than the server sends, so that the end of the response is
    // handled in the context of the request.
    for await (const chunk of response.body) {
      size += chunk.length;
      await setImmediate();
    }
    return size;
  });
  assert.strictEqual(size, 1_000_000);
  return new WeakRef(store);
}

async function checkPool(server, protocol, host) {
  const sockets = new Set();
  server.on('request', (req, res) => res.end('a'.repeat(1_000_000)));
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  // The connection callback should still run in the caller's context.
  const connected = channel('undici:client:connected');
  const onConnect = common.mustCall(() => {
    assert.ok(storage.getStore());
  });
  connected.subscribe(onConnect);

  server.listen(0);
  await once(server, 'listening');
  try {
    const url = `${protocol}://${host}:${server.address().port}`;
    const ref = await fetchInContext(url);
    await gcUntil('collect the store while the connection is open',
                  () => ref.deref() === undefined);
    assert.ok(sockets.size > 0);
  } finally {
    connected.unsubscribe(onConnect);
    server.close();
    for (const socket of sockets) socket.destroy();
  }
}

async function main() {
  const server = createServer({ keepAliveTimeout: 60_000 });
  await checkPool(server, 'http', '127.0.0.1');
  if (common.hasCrypto) {
    const fixtures = require('../common/fixtures');
    const { createSecureServer } = require('node:http2');
    const { setDefaultCACertificates } = require('node:tls');
    setDefaultCACertificates([fixtures.readKey('fake-startcom-root-cert.pem')]);
    // Let the shared timer of Undici run out, so that it is started again.
    await setTimeout(1500);
    await checkPool(createSecureServer({
      key: fixtures.readKey('agent8-key.pem'),
      cert: fixtures.readKey('agent8-cert.pem'),
    }), 'https', 'localhost');
  }
}

main().then(common.mustCall());
