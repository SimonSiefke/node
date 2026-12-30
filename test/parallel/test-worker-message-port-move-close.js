'use strict';

// The original port must be closed when it is moved to another context.

const common = require('../common');
const assert = require('assert');
const vm = require('vm');
const { MessageChannel, moveMessagePortToContext } = require('worker_threads');

const { port1, port2 } = new MessageChannel();
const moved = moveMessagePortToContext(port1, vm.createContext());
moved.onmessage = common.mustCall(({ data }) => {
  assert.strictEqual(data, 'message');
  moved.close();
});
moved.start();
moved.unref();

port1.on('close', common.mustCall(() => {
  // The new port still works after the original one is closed.
  moved.ref();
  port2.postMessage('message');
}));
