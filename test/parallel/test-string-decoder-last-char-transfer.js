'use strict';

// lastChar must not give access to the internal state of the decoder.
// Transferring its buffer used to abort the process on the next call.

require('../common');
const assert = require('assert');
const { StringDecoder } = require('string_decoder');

const euro = Buffer.from('€');

{
  const decoder = new StringDecoder('utf8');
  assert.strictEqual(decoder.write(euro.subarray(0, 2)), '');
  const { lastChar } = decoder;
  assert.deepStrictEqual(lastChar, Buffer.from([0xe2, 0x82, 0, 0]));
  structuredClone(lastChar.buffer, { transfer: [lastChar.buffer] });
  assert.strictEqual(decoder.write(euro.subarray(2)), '€');
  assert.strictEqual(decoder.end(), '');
}

{
  const decoder = new StringDecoder('utf8');
  decoder.write(euro.subarray(0, 2));
  new Uint8Array(decoder.lastChar.buffer).fill(255);
  assert.strictEqual(decoder.lastNeed, 1);
  assert.strictEqual(decoder.write(euro.subarray(2)), '€');
}
