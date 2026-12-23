// A request that is destroyed before the proxy tunnel is established must close
// the connection to the proxy.
import * as common from '../common/index.mjs';
import assert from 'node:assert';
import { once } from 'node:events';
import http from 'node:http';

if (!common.hasCrypto)
  common.skip('missing crypto');

const { default: https } = await import('node:https');

// Never responds to CONNECT.
const proxy = http.createServer();
proxy.on('connect', common.mustCall((req, socket) => {
  socket.on('end', common.mustCall(() => socket.end()));
  socket.resume();
  proxy.emit('tunnel');
}, 4));
proxy.listen(0);
await once(proxy, 'listening');

const createAgent = (options) => new https.Agent({
  ...options,
  proxyEnv: { HTTPS_PROXY: `http://localhost:${proxy.address().port}` },
});

async function destroyDuringTunnel(agent, destroy) {
  const connected = once(proxy, 'tunnel');
  const controller = new AbortController();
  const req = https.get({ host: 'a.invalid', agent, signal: controller.signal });
  const errors = [];
  req.on('error', (err) => errors.push(err));
  req.on('socket', common.mustNotCall());
  const { promise: closed, resolve } = Promise.withResolvers();
  req.on('close', common.mustCall(resolve));
  await connected;
  destroy(req, controller);
  await closed;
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

// Only finishes if all connections are closed.
proxy.close(common.mustCall());
