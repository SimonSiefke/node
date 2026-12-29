// Flags: --expose-gc
'use strict';

// A port must not be kept alive by messages that nobody can receive.

const common = require('../common');
const assert = require('assert');
const { onGC, gcUntil } = require('../common/gc');
const { MessageChannel, receiveMessageOnPort } = require('worker_threads');

// Returns a port with an unread message whose other side is closed.
function createAbandonedPort() {
  const { port1, port2 } = new MessageChannel();
  port1.postMessage('message');
  port1.close();
  return port2;
}

let collected = false;

(async () => {
  const read = createAbandonedPort();
  let started = createAbandonedPort();
  let closed = createAbandonedPort();
  let unused = createAbandonedPort();
  unused.ref();
  onGC(createAbandonedPort(), { ongc() { collected = true; } });

  // The port of an open channel is kept, so the other side is not closed. Use
  // two messages, because the queue of an abandoned port has two entries as
  // well: the unread message and the one that closes the port.
  const { port1 } = new MessageChannel();
  port1.postMessage('message');
  port1.postMessage('message');
  port1.on('close', common.mustNotCall());

  await gcUntil('port is garbage collected', () => collected);

  // The message can still be received.
  assert.deepStrictEqual(receiveMessageOnPort(read), { message: 'message' });
  assert.strictEqual(receiveMessageOnPort(read), undefined);

  // Once it is started or closed, the port is kept until the 'close' event.
  started.on('message', common.mustCall());
  started.on('close', common.mustCall());
  started = undefined;
  closed.close(common.mustCall());
  closed = undefined;

  // Handles that have been collected, but are not closed yet, are skipped.
  unused = undefined;
  globalThis.gc();
  process._getActiveHandles();
})().then(common.mustCall());
