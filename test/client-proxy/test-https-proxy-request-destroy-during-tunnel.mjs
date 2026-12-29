// A request that is destroyed before the proxy tunnel is established must close
// the connection to the proxy.
import * as common from '../common/index.mjs';
import assert from 'node:assert';
import { AsyncLocalStorage } from 'node:async_hooks';
import { once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import * as fixtures from '../common/fixtures.mjs';

if (!common.hasCrypto)
  common.skip('missing crypto');

const { default: https } = await import('node:https');

// Only responds to CONNECT if there is a target.
let target;
const proxy = http.createServer();
proxy.on('connect', common.mustCall((req, socket) => {
  if (target) {
    const upstream = net.connect(target.address().port, () => {
      socket.write('HTTP/1.1 200 Connection established\r\n\r\n');
      socket.pipe(upstream).pipe(socket);
    });
    // The connection can be reset when the request is destroyed.
    upstream.on('error', () => {});
    socket.on('error', () => {});
  } else {
    socket.on('end', common.mustCall(() => socket.end()));
    socket.resume();
  }
  proxy.emit('tunnel');
}, 7));
proxy.listen(0);
await once(proxy, 'listening');

const createAgent = (options) => new https.Agent({
  ...options,
  proxyEnv: { HTTPS_PROXY: `http://localhost:${proxy.address().port}` },
});

const storage = new AsyncLocalStorage();

async function destroyDuringTunnel(agent, destroy) {
  const connected = once(proxy, 'tunnel');
  const controller = new AbortController();
  const req = storage.run('context', () => {
    return https.get({ host: 'a.invalid', agent, signal: controller.signal });
  });
  const errors = [];
  const stores = [];
  req.on('error', (err) => {
    errors.push(err);
    stores.push(storage.getStore());
  });
  req.on('socket', common.mustNotCall());
  const { promise: closed, resolve } = Promise.withResolvers();
  req.on('close', common.mustCall(resolve));
  await connected;
  destroy(req, controller);
  await closed;
  assert.deepStrictEqual(stores, errors.map(() => 'context'));
  assert.deepStrictEqual(Object.keys(agent.sockets), []);
  return errors;
}

const error = new Error('stop');
{
  const errors = await destroyDuringTunnel(createAgent(), (req) => req.destroy());
  assert.deepStrictEqual(errors.map((err) => err.code), ['ECONNRESET']);
}
{
  const errors = await destroyDuringTunnel(createAgent(), (req) => req.destroy(error));
  assert.deepStrictEqual(errors, [error]);
}
{
  const errors = await destroyDuringTunnel(createAgent({ keepAlive: true }),
                                           (req, controller) => controller.abort());
  assert.deepStrictEqual(errors.map((err) => err.name), ['AbortError']);
}
{
  const errors = await destroyDuringTunnel(createAgent(), (req) => req.abort());
  assert.deepStrictEqual(errors, []);
}

// The tunnel is for a request from the queue. The next one gets its turn.
{
  const server = https.createServer({
    key: fixtures.readKey('agent1-key.pem'),
    cert: fixtures.readKey('agent1-cert.pem'),
  }, (req, res) => {
    if (req.url !== '/first') res.end();
  });
  server.listen(0);
  await once(server, 'listening');

  const agent = createAgent({ maxSockets: 1 });
  const get = (path) => https.get({ host: 'a.invalid', path, agent, rejectUnauthorized: false });
  target = server;
  const first = get('/first');
  first.on('error', common.mustCall());
  await once(first, 'socket');

  const destroyed = get('/destroyed');
  destroyed.on('error', common.mustCall((err) => assert.strictEqual(err.code, 'ECONNRESET')));
  destroyed.on('close', common.mustCall());
  const last = get('/last');

  target = undefined;
  const connected = once(proxy, 'tunnel');
  first.destroy();
  await connected;
  target = server;
  destroyed.destroy();
  const [response] = await once(last, 'response');
  response.resume();
  await once(last, 'close');
  assert.deepStrictEqual(Object.keys(agent.requests), []);
  agent.destroy();
  server.close();
}

// Only finishes if all connections are closed.
proxy.close(common.mustCall());
