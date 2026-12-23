'use strict';

// The original port must be closed when it is moved to another context.

const common = require('../common');
const assert = require('assert');
const vm = require('vm');
const { MessageChannel, moveMessagePortToContext } = require('worker_threads');

const { port1, port2 } = new MessageChannel();
port1.on('close', common.mustCall());
port2.on('close', common.mustCall());
// Keep the process alive until port2 is closed as well.
port2.ref();

const moved = moveMessagePortToContext(port1, vm.createContext());
moved.onmessage = common.mustCall(({ data }) => {
  assert.strictEqual(data, 'message');
  moved.close();
});
moved.start();
port2.postMessage('message');
