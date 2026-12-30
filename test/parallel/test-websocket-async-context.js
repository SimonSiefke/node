'use strict';

const common = require('../common');
if (!common.hasCrypto)
  common.skip('missing crypto');

const assert = require('node:assert');
const { AsyncLocalStorage } = require('node:async_hooks');
const WebSocketServer = require('../common/websocket-server');

const storage = new AsyncLocalStorage();
const server = new WebSocketServer({});
server.start().then(common.mustCall(() => {
  storage.run('store', common.mustCall(() => {
    const ws = new WebSocket(`ws://localhost:${server.port}`);
    ws.onopen = common.mustCall(() => {
      assert.strictEqual(storage.getStore(), 'store');
      ws.send('hello');
    });
    ws.onmessage = common.mustCall(() => {
      assert.strictEqual(storage.getStore(), 'store');
      ws.close();
    });
    ws.onclose = common.mustCall(() => {
      assert.strictEqual(storage.getStore(), 'store');
      server.server.close();
    });
  }));
}));
