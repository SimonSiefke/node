'use strict';

const common = require('../common');
const assert = require('assert');
const { spawnSync } = require('child_process');
const vm = require('vm');

// globalThis.DOMException is created when it is read for the first time. That
// must also work from inside of a vm context that uses globalThis as sandbox.

if (process.argv[2] === 'child') {
  const result = vm.runInNewContext(process.argv[3], globalThis);
  assert.strictEqual(result, DOMException);
  assert.strictEqual(new result('message', 'AbortError').code, 20);
  assert.throws(() => structuredClone(() => {}), DOMException);
  return;
}

for (const code of [
  'DOMException',
  'globalThis.DOMException',
  'Object.getOwnPropertyDescriptor(globalThis, "DOMException").value',
  'Object.assign({}, { DOMException }).DOMException',
]) {
  const { status, signal, stderr } =
    spawnSync(process.execPath, [__filename, 'child', code]);
  assert.strictEqual(stderr.toString(), '');
  assert.strictEqual(signal, null);
  assert.strictEqual(status, 0);
}

vm.runInNewContext('check(typeof DOMException)', {
  check: common.mustCall(),
});
