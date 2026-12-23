// Flags: --expose-gc
'use strict';

// A port must not be kept alive by messages that nobody can receive.

const common = require('../common');
const assert = require('assert');
const { onGC, gcUntil } = require('../common/gc');
const { MessageChannel, receiveMessageOnPort } = require('worker_threads');
const { setTimeout } = require('timers/promises');

const count = 10;
let collected = 0;

function createAbandonedPort() {
  const { port1, port2 } = new MessageChannel();
  onGC(port2, { ongc() { collected++; } });
  port1.postMessage('message');
  port1.close();
}

(async () => {
  // The messages can still be received later.
  const first = new MessageChannel();
  first.port1.postMessage('first');
  first.port1.close();
  const second = new MessageChannel();
  second.port1.postMessage('second');
  second.port1.close();
  second.port2.on('close', common.mustCall());

  // The port of an open channel is kept.
  const { port1 } = (() => {
    const { port1, port2 } = new MessageChannel();
    port2.on('message', common.mustCall((message) => {
      assert.strictEqual(message, 'third');
      port2.close();
    }));
    return { port1 };
  })();

  for (let i = 0; i < count; i++) createAbandonedPort();
  await gcUntil('ports are garbage collected', () => collected === count);

  assert.deepStrictEqual(receiveMessageOnPort(first.port2), { message: 'first' });
  assert.strictEqual(receiveMessageOnPort(first.port2), undefined);

  // Once it is started, the port is kept until it is closed.
  second.port2.on('message', common.mustCall((message) => {
    assert.strictEqual(message, 'second');
  }));
  second.port2 = undefined;
  globalThis.gc();

  port1.postMessage('third');
  await setTimeout(1);
})().then(common.mustCall());
