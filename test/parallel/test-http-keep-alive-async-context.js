// Flags: --expose-gc
'use strict';

const common = require('../common');
const assert = require('node:assert/strict');
const { AsyncLocalStorage } = require('node:async_hooks');
const { once } = require('node:events');
const { Agent, createServer, get } = require('node:http');
const { gcUntil } = require('../common/gc');

const storage = new AsyncLocalStorage();
const refs = [];
const agent = new Agent({ keepAlive: true, maxSockets: 1 });
const server = createServer({ keepAliveTimeout: 60_000 }, (req, res) => {
  // The shared Date cache uses a separate, short-lived timer.
  res.sendDate = false;
  const store = {};
  refs.push(new WeakRef(store));
  storage.run(store, () => {
    setImmediate(() => res.end('ok'));
  });
});

async function main() {
  let connections = 0;
  server.on('connection', () => connections++);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  const port = server.address().port;
  try {
    for (let i = 0; i < 10; i++) {
      const request = get({ host: '127.0.0.1', port, agent });
      const [response] = await once(request, 'response');
      response.resume();
      await once(response, 'end');
    }
    await gcUntil('collect completed request contexts on an idle HTTP socket',
                  () => refs.every((ref) => ref.deref() === undefined));
    assert.strictEqual(connections, 1);
    const count = await new Promise((resolve, reject) => {
      server.getConnections((err, count) => (err ? reject(err) : resolve(count)));
    });
    assert.strictEqual(count, 1);
  } finally {
    agent.destroy();
    server.close();
  }
}

main().then(common.mustCall());
