// Flags: --experimental-vm-modules
'use strict';

require('../common');
const assert = require('assert');
const { SyntheticModule } = require('vm');

// Export names that are not strings must not abort the process.

const noop = () => {};
const expected = { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE' };

assert.throws(() => new SyntheticModule(new Array(1), noop), expected);
// eslint-disable-next-line no-sparse-arrays
assert.throws(() => new SyntheticModule(['a', , 'b'], noop), expected);

// Every name is only read once.
{
  let reads = 0;
  const names = ['a'];
  Object.defineProperty(names, 0, { get: () => (reads++ === 0 ? 'a' : 1) });
  const module = new SyntheticModule(names, noop);
  assert.strictEqual(reads, 1);
  assert.deepStrictEqual(Object.keys(module.namespace), ['a']);
}
