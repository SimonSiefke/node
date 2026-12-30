// Flags: --expose-gc
'use strict';

// Contexts are removed from the inspector in a task after they were garbage
// collected. Using them before that task ran must not crash the process.

const common = require('../common');
common.skipIfInspectorDisabled();

const assert = require('assert');
const { Session } = require('inspector');
const vm = require('vm');

const kContexts = 10;

// Errors that are thrown in callbacks of a session only emit a warning.
process.on('warning', common.mustNotCall());

const session = new Session();
session.connect();

const created = [];
session.on('Runtime.executionContextCreated', ({ params }) => {
  created.push(params.context.id);
});
const destroyed = new Set();
session.on('Runtime.executionContextDestroyed', ({ params }) => {
  destroyed.add(params.executionContextId);
});
session.post('Runtime.enable', common.mustSucceed());
created.length = 0;

function createContexts() {
  for (let i = 0; i < kContexts; i++) vm.runInNewContext('console.log(1)');
}

createContexts();
assert.strictEqual(created.length, kContexts);

setImmediate(common.mustCall(() => {
  global.gc();
  assert.strictEqual(destroyed.size, 0);

  let failed = 0;
  for (const contextId of created) {
    for (const [method, params] of [
      ['Runtime.evaluate', { expression: '1', contextId }],
      ['Runtime.callFunctionOn', {
        functionDeclaration: 'function() {}',
        executionContextId: contextId,
      }],
      ['Runtime.globalLexicalScopeNames', { executionContextId: contextId }],
      ['Runtime.addBinding', { name: 'a', executionContextId: contextId }],
    ]) {
      session.post(method, params, common.mustCall((error) => {
        if (!error) return;
        assert.match(error.message, /Cannot find (execution )?context with/);
        failed++;
      }));
    }
  }
  assert.notStrictEqual(failed, 0);

  // Uses all contexts.
  session.post('Runtime.addBinding', { name: 'b' }, common.mustSucceed());
  delete globalThis.b;

  // Reports the console messages of all contexts.
  const other = new Session();
  other.connect();
  other.on('Runtime.consoleAPICalled', common.mustCall(({ params }) => {
    assert.strictEqual(params.type, 'log');
  }, kContexts));
  other.post('Runtime.enable', common.mustSucceed());
  other.disconnect();

  // The tasks that remove the contexts run before the next immediate.
  setImmediate(common.mustCall(() => {
    assert.notStrictEqual(destroyed.size, 0);
    created.length = 0;
    session.post('Runtime.disable');
    session.post('Runtime.enable');
    assert.strictEqual(created.length, 1 + kContexts - destroyed.size);
    session.disconnect();
  }));
}));
