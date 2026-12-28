// Flags: --expose-gc
'use strict';

const common = require('../common');
const assert = require('node:assert/strict');
const { gcUntil } = require('../common/gc');

if (typeof WebAssembly !== 'object') common.skip('missing WebAssembly');

const bytes = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);
const headers = { 'content-type': 'application/wasm' };

async function consumeAndInstantiate() {
  const response = new Response(bytes, { headers });
  await response.arrayBuffer();
  const weak = new WeakRef(response);
  await assert.rejects(WebAssembly.instantiateStreaming(response), {
    code: 'ERR_WEBASSEMBLY_RESPONSE',
  });
  return weak;
}

async function compileFailingStream() {
  let sentHeader = false;
  const response = new Response(new ReadableStream({
    pull(controller) {
      if (sentHeader) {
        controller.error(new Error('body failed'));
      } else {
        controller.enqueue(bytes);
        sentHeader = true;
      }
    },
  }, { highWaterMark: 0 }), { headers });
  const weak = new WeakRef(response);
  await assert.rejects(WebAssembly.compileStreaming(response), /body failed/);
  return weak;
}

async function main() {
  const used = await consumeAndInstantiate();
  const interrupted = await compileFailingStream();
  await gcUntil('collect a used WebAssembly response',
                () => used.deref() === undefined);
  await gcUntil('collect an interrupted WebAssembly response',
                () => interrupted.deref() === undefined);
}

main().then(common.mustCall());
