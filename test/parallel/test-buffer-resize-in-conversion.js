'use strict';

require('../common');
const assert = require('assert');

// Converting an argument to a number can run user code. The process must not
// crash if that code shrinks the memory of the buffer.

const size = 1024 * 1024;

function test(method, getArgs, expected) {
  const arrayBuffer = new ArrayBuffer(size, { maxByteLength: size });
  const buffer = Buffer.from(arrayBuffer);
  const shrink = (value) => ({
    valueOf() {
      arrayBuffer.resize(0);
      return value;
    },
  });
  const run = () => buffer[method](...getArgs(shrink));
  if (typeof expected === 'string') {
    assert.throws(run, { code: expected });
  } else {
    assert.strictEqual(run(), expected);
  }
  assert.strictEqual(buffer.length, 0);
}

test('fill', (shrink) => [shrink(1)], 'ERR_BUFFER_OUT_OF_BOUNDS');

for (const encoding of [
  'ascii', 'base64', 'base64url', 'hex', 'latin1', 'ucs2', 'utf8',
]) {
  const slice = `${encoding}Slice`;
  test(slice, (shrink) => [shrink(0), size], 'ERR_OUT_OF_RANGE');
  test(slice, (shrink) => [0, shrink(size)], 'ERR_OUT_OF_RANGE');
}

for (const encoding of ['base64', 'base64url', 'hex', 'ucs2']) {
  const write = `${encoding}Write`;
  test(write, (shrink) => ['abcd', shrink(size - 8)], 'ERR_BUFFER_OUT_OF_BOUNDS');
  test(write, (shrink) => ['abcd', size - 8, shrink(4)], 'ERR_BUFFER_OUT_OF_BOUNDS');
  test(write, (shrink) => ['abcd', 0, shrink(4)], 0);
}

// The end defaults to the current length.
{
  const arrayBuffer = new ArrayBuffer(8, { maxByteLength: 8 });
  const buffer = Buffer.from(arrayBuffer).fill('a');
  const start = { valueOf() { arrayBuffer.resize(4); return 1; } };
  assert.strictEqual(buffer.latin1Slice(start), 'aaa');
}
