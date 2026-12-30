// Flags: --expose-internals
'use strict';

// A scope must not leave its storage in the async context.

const common = require('../common');
const assert = require('assert');
const { AsyncLocalStorage } = require('async_hooks');
const dc = require('diagnostics_channel');
const AsyncContextFrame = require('internal/async_context_frame');

const frame = AsyncContextFrame.current();

{
  const storage = new AsyncLocalStorage();
  const scope = storage.withScope(1);
  assert.strictEqual(storage.getStore(), 1);
  scope.dispose();
  assert.strictEqual(storage.getStore(), undefined);
  assert.strictEqual(AsyncContextFrame.current(), frame);
  scope.dispose();
  assert.strictEqual(AsyncContextFrame.current(), frame);
}

// Nested.
{
  const a = new AsyncLocalStorage();
  const b = new AsyncLocalStorage({ defaultValue: 'default' });
  const first = a.withScope(1);
  const second = b.withScope(2);
  const third = a.withScope(3);
  assert.deepStrictEqual([a.getStore(), b.getStore()], [3, 2]);
  third.dispose();
  assert.deepStrictEqual([a.getStore(), b.getStore()], [1, 2]);
  second.dispose();
  assert.deepStrictEqual([a.getStore(), b.getStore()], [1, 'default']);
  first.dispose();
  assert.strictEqual(AsyncContextFrame.current(), frame);
}

// Changes of other storages are kept.
{
  const a = new AsyncLocalStorage();
  const b = new AsyncLocalStorage();
  const scope = a.withScope(1);
  b.enterWith(2);
  scope.dispose();
  assert.deepStrictEqual([a.getStore(), b.getStore()], [undefined, 2]);
  AsyncContextFrame.set(frame);
}

// A storage that is disabled in the scope stays disabled.
{
  const a = new AsyncLocalStorage();
  const b = new AsyncLocalStorage();
  b.enterWith(2);
  const scope = a.withScope(1);
  b.disable();
  scope.dispose();
  assert.deepStrictEqual([a.getStore(), b.getStore()], [undefined, undefined]);
  AsyncContextFrame.set(frame);
}

{
  const storage = new AsyncLocalStorage();
  const channel = dc.channel('test');
  channel.bindStore(storage);
  channel.runStores('data', common.mustCall(() => {
    assert.strictEqual(storage.getStore(), 'data');
  }));
  channel.unbindStore(storage);
  assert.strictEqual(AsyncContextFrame.current(), frame);
}
