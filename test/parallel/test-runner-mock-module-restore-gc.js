// Flags: --expose-gc --experimental-test-module-mocks
'use strict';

const common = require('../common');
const { isMainThread } = require('node:worker_threads');

if (!isMainThread) {
  common.skip('registering customization hooks in Workers does not work');
}

const { gcUntil } = require('../common/gc');
const { mock, test } = require('node:test');

test('does not keep a module mock after restoring it', async () => {
  const refs = [];
  for (let i = 0; i < 10; i++) {
    const ctx = mock.module('node:readline', { exports: { fn() {} } });
    ctx.restore();
    refs.push(new WeakRef(ctx));
  }
  // The last mock can still be referenced from the stack.
  await gcUntil('module', () => refs.filter((ref) => ref.deref()).length <= 1);
});
