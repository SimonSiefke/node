// Flags: --expose-gc
'use strict';

const common = require('../common');
if (!common.hasCrypto)
  common.skip('missing crypto');

const assert = require('node:assert');
const { AsyncLocalStorage } = require('node:async_hooks');
const { once } = require('node:events');
const { gcUntil } = require('../common/gc');
const WebSocketServer = require('../common/websocket-server');

const storage = new AsyncLocalStorage();
const checkStore = common.mustCall(() => {
  assert.strictEqual(storage.getStore()?.name, 'store');
}, 3);

const server = new WebSocketServer({});
server.start().then(async () => {
  let store = { name: 'store' };
  const ref = new WeakRef(store);
  const ws = storage.run(store, () => new WebSocket(`ws://localhost:${server.port}`));
  store = undefined;
  ws.onopen = () => {
    checkStore();
    ws.send('hello');
  };
  ws.onmessage = () => {
    checkStore();
    ws.close();
  };
  ws.onclose = checkStore;
  await once(ws, 'close');
  server.server.close();

  // The closed WebSocket is still in use, but not its context.
  await gcUntil('the store is collected', () => ref.deref() === undefined);
  assert.strictEqual(ws.readyState, WebSocket.CLOSED);
}).then(common.mustCall());
