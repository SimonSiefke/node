'use strict';

// Evaluating to a deeply nested object must fail with a protocol error instead
// of aborting the process.

const common = require('../common');
common.skipIfInspectorDisabled();

const assert = require('assert');
const { Session } = require('inspector');

function nest(depth) {
  const root = {};
  let object = root;
  for (let i = 0; i < depth; i++) object = object.next = {};
  return root;
}

const session = new Session();
session.connect();
globalThis.nest = nest;
common.allowGlobals(nest);

const deep = { serializationOptions: { serialization: 'deep' } };

session.post('Runtime.evaluate', {
  expression: 'nest(200)',
  returnByValue: true,
}, common.mustSucceed(({ result }) => {
  assert.deepStrictEqual(result.value, nest(200));
}));

for (const params of [
  { expression: 'nest(350)', returnByValue: true },
  { expression: 'nest(200)', ...deep },
]) {
  session.post('Runtime.evaluate', params, common.mustCall((error) => {
    assert.match(error.message, /Failed to convert response to JSON/);
  }));
}

// The session still works.
session.post('Runtime.evaluate', { expression: '1 + 1' },
             common.mustSucceed(({ result }) => {
               assert.strictEqual(result.value, 2);
             }));
