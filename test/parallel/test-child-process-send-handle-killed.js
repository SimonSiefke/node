'use strict';

// When a child process exits before it has received the sockets that were sent
// to it, the sockets should be closed and 'disconnect' should be emitted.

const common = require('../common');
const fixtures = require('../common/fixtures');
const assert = require('assert');
const { fork } = require('child_process');
const net = require('net');

function test({ disconnect }) {
  const sockets = [];
  const server = net.createServer(common.mustCall((socket) => {
    sockets.push(socket);
    if (sockets.length < 3) return;
    server.close();

    // This child exits without reading the messages.
    const child = fork(fixtures.path('exit.js'));
    child.on('disconnect', common.mustCall());
    child.send('sent', sockets[0]);
    // The other messages are queued until the first socket is received.
    child.send('queued', sockets[1], common.mustCall((err) => {
      assert.strictEqual(err.code, 'ERR_IPC_CHANNEL_CLOSED');
    }));
    child.send('queued', sockets[2], { keepOpen: true }, common.mustCall((err) => {
      assert.strictEqual(err.code, 'ERR_IPC_CHANNEL_CLOSED');
      assert.strictEqual(sockets[2].destroyed, false);
      sockets[2].destroy();
    }));
    // A message without a socket and callback is queued too.
    child.send('queued');
    if (disconnect) child.disconnect();
  }, 3));

  server.listen(0, common.mustCall(() => {
    for (let i = 0; i < 3; i++)
      net.connect(server.address().port).resume().on('close', common.mustCall());
  }));
}

test({ disconnect: false });
test({ disconnect: true });
