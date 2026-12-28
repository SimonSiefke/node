// Flags: --expose-gc
'use strict';

const common = require('../common');
const assert = require('node:assert/strict');
const { AsyncLocalStorage } = require('node:async_hooks');
const { channel } = require('node:diagnostics_channel');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { gcUntil } = require('../common/gc');

const storage = new AsyncLocalStorage();

async function fetchInContext(url) {
  const store = {};
  const reference = new WeakRef(store);
  const { text, responseStore } = await storage.run(store, async () => {
    const response = await fetch(url);
    const text = await response.text();
    return { text, responseStore: storage.getStore() };
  });
  assert.strictEqual(text, 'ok');
  assert.strictEqual(responseStore, store);
  return reference;
}

async function checkPool(server, protocol, host) {
  const sockets = new Set();
  server.on('request', (req, res) => res.end('ok'));
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  // The connection callback should still run in the caller's context.
  const connected = channel('undici:client:connected');
  const onConnect = common.mustCallAtLeast(() => {
    assert.ok(storage.getStore());
  });
  connected.subscribe(onConnect);

  server.listen(0);
  await once(server, 'listening');
  try {
    const url = `${protocol}://${host}:${server.address().port}`;
    const refs = [];
    for (let i = 0; i < 10; i++) {
      refs.push(await fetchInContext(url));
    }
    await gcUntil('collect fetch contexts while sockets remain open',
                  () => refs.every((ref) => ref.deref() === undefined));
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
    await checkPool(createSecureServer({
      key: fixtures.readKey('agent8-key.pem'),
      cert: fixtures.readKey('agent8-cert.pem'),
    }), 'https', 'localhost');
  }
}

main().then(common.mustCall());
