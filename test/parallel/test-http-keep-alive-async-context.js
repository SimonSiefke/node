// Flags: --expose-gc
'use strict';

const common = require('../common');
const { gcUntil } = require('../common/gc');
const assert = require('node:assert/strict');
const { AsyncLocalStorage } = require('node:async_hooks');
const { Agent, createServer, get } = require('node:http');
const { connect } = require('node:net');

const storage = new AsyncLocalStorage();

// An idle keep-alive connection must not keep the store of its last request.
{
  let ref;
  const server = createServer({ keepAliveTimeout: 60_000 }, common.mustCall((req, res) => {
    // The timer of the shared Date cache keeps the store too, for up to a second.
    res.sendDate = false;
    const store = {};
    ref = new WeakRef(store);
    storage.run(store, common.mustCall(() => {
      // Runs after the timer was started, in the context of the request.
      res.on('finish', common.mustCall(() => {
        assert.strictEqual(storage.getStore(), ref.deref());
      }));
      res.end();
    }));
  }));

  server.listen(0, common.mustCall(() => {
    const agent = new Agent({ keepAlive: true });
    get({ port: server.address().port, agent }, common.mustCall((res) => {
      res.resume();
      res.on('end', common.mustCall(async () => {
        await gcUntil('store is collected', () => ref.deref() === undefined);
        // The connection is still open.
        server.getConnections(common.mustSucceed((count) => {
          assert.strictEqual(count, 1);
          agent.destroy();
          server.close();
        }));
      }));
    }));
  }));
}

// The keep-alive timeout runs in the context of the connection, which is the
// one that listen() was called in.
{
  const server = createServer({
    keepAliveTimeout: 1,
    keepAliveTimeoutBuffer: 0,
  }, common.mustCall((req, res) => {
    storage.run('request', () => res.end());
  }));

  server.on('timeout', common.mustCall((socket) => {
    assert.strictEqual(storage.getStore(), 'server');
    socket.destroy();
    server.close();
  }));

  storage.run('server', common.mustCall(() => {
    server.listen(0, common.mustCall(() => {
      const client = connect(server.address().port);
      client.write('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n');
      client.resume();
    }));
  }));
}
