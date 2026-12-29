'use strict';

require('../common');
const assert = require('assert');
const vm = require('vm');

// V8 returns no function and throws no exception if a parameter is not an
// identifier or if a context extension is a proxy. This must not abort the
// process.
const expected = { name: 'TypeError', code: 'ERR_INVALID_ARG_VALUE' };

assert.throws(() => vm.compileFunction('', ['a b']), expected);

assert.throws(() => {
  vm.compileFunction('', [], { contextExtensions: [new Proxy({}, {})] });
}, expected);
