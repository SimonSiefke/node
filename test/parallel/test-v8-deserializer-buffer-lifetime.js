// Flags: --expose-gc
'use strict';

require('../common');
const assert = require('assert');
const v8 = require('v8');

// A Deserializer must keep the memory of its input until everything was read.

const value = [1, 'abc', Buffer.from('test')];

// Memory of this size is returned to the operating system when it is freed, so
// that reading it crashes the process.
const largeSize = 64 * 1024 * 1024;

// This is a separate function, so that the ArrayBuffer is not referenced by the
// function that calls gc().
function createDeserializer(size, options, release) {
  const arrayBuffer = new ArrayBuffer(size, options);
  new Uint8Array(arrayBuffer).set(v8.serialize(value));
  const deserializer = new v8.DefaultDeserializer(new Uint8Array(arrayBuffer));
  release(arrayBuffer, deserializer);
  return deserializer;
}

function createReleasedDeserializer(...args) {
  const deserializer = createDeserializer(...args);
  // V8 frees the memory on another thread. The second call waits for that.
  globalThis.gc();
  globalThis.gc();
  assert.strictEqual(deserializer.readHeader(), true);
  return deserializer;
}

// Resized
{
  const deserializer = createReleasedDeserializer(
    1024, { maxByteLength: 1024 }, (arrayBuffer) => arrayBuffer.resize(0));
  assert.deepStrictEqual(deserializer.readValue(), value);
}

// Transferred. Buffers in the value can't be created anymore.
{
  const deserializer = createReleasedDeserializer(
    largeSize, {}, (arrayBuffer) => {
      structuredClone(arrayBuffer, { transfer: [arrayBuffer] });
    });
  assert.throws(() => deserializer.readValue(), TypeError);
}

// Not referenced anymore
{
  const deserializer = createReleasedDeserializer(
    largeSize, {}, (arrayBuffer, deserializer) => {
      deserializer.buffer = Buffer.alloc(0);
    });
  assert.throws(() => deserializer.readValue(), RangeError);
}

// Writes to growable shared memory stay visible.
{
  const buffer = new SharedArrayBuffer(1024, { maxByteLength: 2048 });
  const deserializer = new v8.DefaultDeserializer(new Uint8Array(buffer));
  new Uint8Array(buffer).set(v8.serialize(value));
  assert.strictEqual(deserializer.readHeader(), true);
  assert.deepStrictEqual(deserializer.readValue(), value);
}

// The garbage collector knows about the copy of resizable memory.
{
  const size = 1024 * 1024;
  const arrayBuffer = new ArrayBuffer(size, { maxByteLength: size });
  const { external } = process.memoryUsage();
  const deserializer = new v8.Deserializer(new Uint8Array(arrayBuffer));
  assert(process.memoryUsage().external - external >= size);
  assert.strictEqual(deserializer.buffer.length, size);
}
