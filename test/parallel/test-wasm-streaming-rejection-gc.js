// Flags: --expose-gc
'use strict';

const common = require('../common');
const assert = require('assert');
const { gcUntil } = require('../common/gc');

if (typeof WebAssembly !== 'object') common.skip('missing WebAssembly');

// This test ensures that a rejected WebAssembly.compileStreaming() call does not
// keep the Response in memory, even while the error is still in use.

async function rejectResponse() {
  const response = new Response(null, {
    status: 404,
    headers: { 'content-type': 'application/wasm' },
  });
  const error = await WebAssembly.compileStreaming(response)
    .then(common.mustNotCall(), (err) => err);
  assert.strictEqual(error.code, 'ERR_WEBASSEMBLY_RESPONSE');
  return { error, response: new WeakRef(response) };
}

(async () => {
  const kept = await rejectResponse();
  await gcUntil('collect the response', () => kept.response.deref() === undefined);
  // The native stream object must not keep the rejected promise and its error.
  kept.error = new WeakRef(kept.error);
  await gcUntil('collect the error', () => kept.error.deref() === undefined);
})().then(common.mustCall());
