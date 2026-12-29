'use strict';

const common = require('../common');
common.skipIfInspectorDisabled();

const assert = require('assert');
const { Session } = require('inspector');

// session.disconnect() must not destroy the session while the inspector still
// uses it. Errors that are thrown by listeners and callbacks of a session are
// only emitted as warnings, so nothing is asserted in them.

function test(event, start) {
  const session = new Session();
  session.connect();
  // No further notifications are expected, so this is called only once.
  session.on(event, common.mustCall(() => session.disconnect()));
  start(session);
  assert.throws(() => session.post('Runtime.enable'), {
    code: 'ERR_INSPECTOR_NOT_CONNECTED',
  });

  // The session can be used again.
  session.connect();
  let response;
  session.post('Runtime.evaluate', { expression: '1 + 1' }, (err, result) => {
    response = result;
  });
  assert.strictEqual(response.result.value, 2);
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

test('HeapProfiler.addHeapSnapshotChunk', (session) => {
  session.post('HeapProfiler.startTrackingHeapObjects');
  // Unlike takeHeapSnapshot, this creates the snapshot synchronously.
  session.post('HeapProfiler.stopTrackingHeapObjects');
});

// While other sessions receive the same notification
for (let i = 0; i < 3; i++) {
  const session = new Session();
  session.connect();
  session.post('Runtime.enable');
  session.on('Runtime.consoleAPICalled', common.mustCall(() => {
    session.disconnect();
  }));
}
console.log('message');

// In JavaScript that is run by a command
{
  const session = new Session();
  session.connect();
  Object.defineProperty(globalThis, 'binding', {
    get: () => undefined,
    set: common.mustCall(() => session.disconnect()),
  });
  session.post('Runtime.addBinding', { name: 'binding' });
  assert.throws(() => session.post('Runtime.enable'), {
    code: 'ERR_INSPECTOR_NOT_CONNECTED',
  });
}

// While post() creates the message. The command must not run, neither in the old
// nor in the new connection.
{
  const session = new Session();
  session.connect();
  session.post('Runtime.enable');
  session.on('Runtime.consoleAPICalled', common.mustCall(() => {
    session.disconnect();
    session.connect();
  }));
  session.post('Runtime.evaluate', {
    get expression() {
      console.log('message');
      return 'globalThis.evaluated = true';
    },
  });
  assert.strictEqual(globalThis.evaluated, undefined);
  session.disconnect();
}

// In the callback of a command, the session is destroyed right away.
// Otherwise it would stop the heap profiler of the next session later.
{
  const first = new Session();
  const second = new Session();
  first.connect();
  // A command that never responds doesn't change this.
  first.post('Runtime.evaluate', {
    expression: 'new Promise(() => {})', awaitPromise: true,
  });
  first.post('HeapProfiler.startSampling', common.mustCall(() => {
    first.disconnect();
    second.connect();
    second.post('HeapProfiler.startSampling');
  }));
  setImmediate(common.mustCall(() => {
    let error;
    second.post('HeapProfiler.stopSampling', (err) => { error = err; });
    assert.strictEqual(error, null);
    second.disconnect();
  }));
}
