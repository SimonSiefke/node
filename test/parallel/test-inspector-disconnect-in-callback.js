'use strict';

const common = require('../common');
common.skipIfInspectorDisabled();

const assert = require('assert');
const { Session } = require('inspector');
const vm = require('vm');

// session.disconnect() must not crash the process if it is called by a
// callback of the same session.

function test(event, start) {
  const session = new Session();
  session.connect();
  let disconnected = false;
  // No further notifications are expected, so this is called only once.
  session.on(event, common.mustCall(() => {
    session.disconnect();
    disconnected = true;
    assert.throws(() => session.post('Runtime.enable'), {
      code: 'ERR_INSPECTOR_NOT_CONNECTED',
    });
  }));
  start(session);
  assert.ok(disconnected);

  // The session can be used again.
  session.removeAllListeners();
  session.connect();
  session.post('Runtime.evaluate', { expression: '1 + 1' },
               common.mustSucceed(({ result }) => {
                 assert.strictEqual(result.value, 2);
               }));
  session.disconnect();
}

test('Runtime.executionContextCreated', (session) => {
  session.post('Runtime.enable');
});

test('Runtime.consoleAPICalled', (session) => {
  session.post('Runtime.enable');
  console.log('message');
});

test('Debugger.scriptParsed', (session) => {
  session.post('Debugger.enable');
});

test('Debugger.paused', (session) => {
  session.post('Debugger.enable');
  debugger; // eslint-disable-line no-debugger
});

test('HeapProfiler.addHeapSnapshotChunk', (session) => {
  session.post('HeapProfiler.startTrackingHeapObjects');
  // Unlike takeHeapSnapshot, this creates the snapshot synchronously.
  session.post('HeapProfiler.stopTrackingHeapObjects');
});

// In the callback of a command
for (const method of [
  'Runtime.enable', 'Runtime.getHeapUsage', 'Debugger.enable',
  'NodeTracing.getCategories', 'Unknown.method',
]) {
  const session = new Session();
  session.connect();
  session.post(method, common.mustCall(() => session.disconnect()));
}

// In the code that is evaluated by a command
{
  const session = new Session();
  session.connect();
  globalThis.disconnect = common.mustCall(() => session.disconnect());
  common.allowGlobals(globalThis.disconnect);
  session.post('Runtime.evaluate', { expression: 'disconnect()' },
               common.expectsError({ code: 'ERR_INSPECTOR_CLOSED' }));
}

// While other sessions receive the same notification
{
  const sessions = Array.from({ length: 3 }, () => new Session());
  for (const session of sessions) {
    session.connect();
    session.post('Runtime.enable');
    session.on('Runtime.executionContextCreated', common.mustCall(() => {
      session.disconnect();
    }));
  }
  vm.createContext();
}
