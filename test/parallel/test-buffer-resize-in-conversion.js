// Flags: --allow-natives-syntax --expose-internals
'use strict';

require('../common');
const assert = require('assert');
const internalBuffer = require('internal/buffer');
const { internalBinding } = require('internal/test/binding');
const binding = internalBinding('buffer');

// Converting an argument to a number can run user code. The process must not
// crash if that code shrinks or detaches the memory of the buffer.

const size = 16;

function test(fn, expected) {
  for (const method of ['resize', 'transfer']) {
    const arrayBuffer = new ArrayBuffer(size, { maxByteLength: size });
    const buffer = Buffer.from(arrayBuffer);
    const shrink = (value) => ({
      valueOf() {
        arrayBuffer[method](0);
        return value;
      },
    });
    const run = () => fn(buffer, shrink);
    if (typeof expected === 'string') {
      assert.throws(run, { code: expected });
    } else {
      assert.strictEqual(run(), expected);
    }
    assert.strictEqual(buffer.length, 0);
  }
}

test((buffer, shrink) => buffer.fill(shrink(1)), 'ERR_BUFFER_OUT_OF_BOUNDS');

for (const encoding of [
  'ascii', 'base64', 'base64url', 'hex', 'latin1', 'ucs2', 'utf8',
]) {
  const slice = `${encoding}Slice`;
  test((buffer, shrink) => buffer[slice](shrink(0), size), 'ERR_OUT_OF_RANGE');
  test((buffer, shrink) => buffer[slice](0, shrink(size)), 'ERR_OUT_OF_RANGE');
  // The indexes are not checked if the buffer is empty.
  assert.strictEqual(Buffer.alloc(0)[slice](-1), '');
}

for (const write of [
  (buffer, ...args) => buffer.base64Write(...args),
  (buffer, ...args) => buffer.base64urlWrite(...args),
  (buffer, ...args) => buffer.hexWrite(...args),
  (buffer, ...args) => buffer.ucs2Write(...args),
  // The public methods of these encodings only pass numbers.
  binding.asciiWriteStatic,
  binding.latin1WriteStatic,
  binding.utf8WriteStatic,
]) {
  test((buffer, shrink) => write(buffer, 'abcd', shrink(8), 4), 'ERR_BUFFER_OUT_OF_BOUNDS');
  test((buffer, shrink) => write(buffer, 'abcd', 8, shrink(4)), 'ERR_BUFFER_OUT_OF_BOUNDS');
  test((buffer, shrink) => write(buffer, 'abcd', 0, shrink(4)), 0);
}

// The end defaults to the current length.
{
  const arrayBuffer = new ArrayBuffer(8, { maxByteLength: 8 });
  const buffer = Buffer.from(arrayBuffer).fill('a');
  const start = { valueOf() { arrayBuffer.resize(4); return 1; } };
  assert.strictEqual(buffer.latin1Slice(start), 'aaa');
}

// Optimized calls must not abort. NaN passes the check of the length.
// All calls use the same buffer, because each resizable buffer has its own
// hidden class, and another one would deoptimize the function.
for (const name of ['asciiWrite', 'latin1Write', 'utf8Write']) {
  const write = internalBuffer[name];
  const arrayBuffer = new ArrayBuffer(size, { maxByteLength: size });
  const buffer = Buffer.from(arrayBuffer);
  let newLength = size;
  const length = { valueOf() { arrayBuffer.resize(newLength); return NaN; } };
  eval('%PrepareFunctionForOptimization(write)');
  assert.strictEqual(write(buffer, 'abc', 4, length), 0);
  eval('%OptimizeFunctionOnNextCall(write)');
  assert.strictEqual(write(buffer, 'abc', 4, length), 0);
  newLength = 0;
  assert.throws(() => write(buffer, 'abc', 4, length),
                { code: 'ERR_BUFFER_OUT_OF_BOUNDS' });
}
