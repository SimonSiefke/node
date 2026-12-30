'use strict';

// Evaluating to a deeply nested object must fail with a protocol error instead
// of aborting the process.

const common = require('../common');
common.skipIfInspectorDisabled();

const assert = require('assert');
const { Session } = require('inspector/promises');

function nest(depth) {
  const root = {};
  let object = root;
  for (let i = 0; i < depth; i++) object = object.next = {};
  return root;
}

(async () => {
  const session = new Session();
  session.connect();

  // The conversion to JSON allows 300 nested maps and arrays. Deep
  // serialization needs three of them per object.
  for (const params of [
    { expression: `(${nest})(350)`, returnByValue: true },
    { expression: `(${nest})(120)`, serializationOptions: { serialization: 'deep' } },
  ]) {
    await assert.rejects(session.post('Runtime.evaluate', params), {
      code: 'ERR_INSPECTOR_COMMAND',
      message: /Failed to convert response to JSON/,
    });
  }
})().then(common.mustCall());
