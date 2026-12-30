// Flags: --expose-gc
// A connection tunneled through a proxy must not keep the async context of the
// fetch() that opened it.

import * as common from '../common/index.mjs';
import assert from 'node:assert';
import { AsyncLocalStorage } from 'node:async_hooks';
import { once } from 'node:events';
import http from 'node:http';
import { createProxyServer } from '../common/proxy-server.js';
import fixtures from '../common/fixtures.js';
import { gcUntil } from '../common/gc.js';

if (!common.hasCrypto)
  common.skip('missing crypto');

// https and tls must be dynamically imported so that builds without crypto
// support can skip them.
const { default: https } = await import('node:https');
const { default: tls } = await import('node:tls');
tls.setDefaultCACertificates([fixtures.readKey('fake-startcom-root-cert.pem')]);

const server = https.createServer({
  cert: fixtures.readKey('agent8-cert.pem'),
  key: fixtures.readKey('agent8-key.pem'),
  keepAliveTimeout: 60_000,
}, common.mustCall((req, res) => res.end('ok')));
server.listen(0);
await once(server, 'listening');

const { proxy } = createProxyServer();
proxy.listen(0);
await once(proxy, 'listening');

http.setGlobalProxyFromEnv({
  https_proxy: `http://localhost:${proxy.address().port}`,
});

const storage = new AsyncLocalStorage();

async function fetchInContext() {
  const store = {};
  const text = await storage.run(store, async () => {
    const response = await fetch(`https://localhost:${server.address().port}`);
    return response.text();
  });
  assert.strictEqual(text, 'ok');
  return new WeakRef(store);
}

const ref = await fetchInContext();
await gcUntil('the store is collected while the connection is open',
              () => ref.deref() === undefined);
proxy.close();
server.close();
