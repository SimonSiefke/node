'use strict';

require('../common');
const assert = require('assert');
const vm = require('vm');

// V8 rejects these without throwing an exception. This must not abort the
// process.
const expected = { name: 'TypeError', code: 'ERR_INVALID_ARG_VALUE' };

for (const param of ['', ' ', 'a b', 'a,b', 'a = 1', '...a', '{a}', '\0', '1']) {
  assert.throws(() => vm.compileFunction('return 1', [param]), expected);
  assert.throws(() => vm.compileFunction('return 1', ['b', param]), expected);
}

for (const contextExtension of [new Proxy({}, {})]) {
  assert.throws(
    () => vm.compileFunction('return 1', [], {
      contextExtensions: [contextExtension],
    }), expected);
}

assert.strictEqual(vm.compileFunction('return a', ['a'])(1), 1);
