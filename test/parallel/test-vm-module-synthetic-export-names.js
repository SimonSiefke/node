// Flags: --experimental-vm-modules
'use strict';

require('../common');
const assert = require('assert');
const { SyntheticModule } = require('vm');

// Unusual arrays of export names must not abort the process.

const noop = () => {};

// Holes are not strings.
assert.throws(() => new SyntheticModule(new Array(1), noop), {
  name: 'TypeError',
  code: 'ERR_INVALID_ARG_TYPE',
  message: 'The "exportNames[0]" argument must be of type string. ' +
           'Received undefined',
});

// A proxy of an array is allowed.
{
  const module = new SyntheticModule(new Proxy(['a'], {}), noop);
  assert.deepStrictEqual(Object.keys(module.namespace), ['a']);
}

// Every name is only read once.
{
  let reads = 0;
  const names = ['a', 'b'];
  Object.defineProperty(names, 1, { get: () => (reads++ === 0 ? 'b' : 1) });
  const module = new SyntheticModule(names, noop);
  assert.strictEqual(reads, 1);
  assert.deepStrictEqual(Object.keys(module.namespace), ['a', 'b']);
}
