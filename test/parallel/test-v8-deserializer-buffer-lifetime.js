// Flags: --expose-gc
'use strict';

require('../common');
const assert = require('assert');
const v8 = require('v8');

// The process must not crash if the memory passed to a Deserializer is
// released before everything was read.

const size = 16 * 1024 * 1024;
const value = [1, 2, 'abc'];

function check(createBuffer, release) {
  const arrayBuffer = createBuffer();
  new Uint8Array(arrayBuffer).set(v8.serialize(value));
  const deserializer = new v8.Deserializer(new Uint8Array(arrayBuffer));
  release(arrayBuffer, deserializer);
  globalThis.gc();
  assert.strictEqual(deserializer.readHeader(), true);
  assert.deepStrictEqual(deserializer.readValue(), value);
  return deserializer;
}

// Resized
{
  const deserializer = check(
    () => new ArrayBuffer(size, { maxByteLength: size }),
    (arrayBuffer) => arrayBuffer.resize(0));
  assert.throws(() => deserializer.readRawBytes(1), RangeError);
}

// Detached
{
  const deserializer = check(
    () => new ArrayBuffer(size),
    (arrayBuffer) => {
      structuredClone(arrayBuffer, { transfer: [arrayBuffer] });
    });
  assert.throws(() => deserializer.readRawBytes(1), TypeError);
}

// Not referenced anymore
check(() => new ArrayBuffer(size), (arrayBuffer, deserializer) => {
  structuredClone(arrayBuffer, { transfer: [arrayBuffer] });
  deserializer.buffer = undefined;
});

// Growable shared memory can only become larger.
check(() => new SharedArrayBuffer(size, { maxByteLength: size * 2 }),
      (arrayBuffer) => arrayBuffer.grow(size * 2));
