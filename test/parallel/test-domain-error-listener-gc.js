// Flags: --expose-gc
'use strict';

const common = require('../common');
const assert = require('assert');
const domain = require('domain');
const { setImmediate: nextTurn } = require('timers/promises');
const { gcUntil } = require('../common/gc');

const hasExceptionHandler = () => process.hasUncaughtExceptionCaptureCallback();

// The exception handler is installed while a domain has an 'error' listener.
{
  const a = domain.create();
  const b = domain.create();
  const listener = common.mustNotCall();
  assert.strictEqual(hasExceptionHandler(), false);
  a.on('error', listener);
  a.on('error', listener);
  b.once('error', listener);
  a.removeListener('error', listener);
  b.removeListener('error', listener);
  assert.strictEqual(hasExceptionHandler(), true);
  a.removeListener('error', listener);
  assert.strictEqual(hasExceptionHandler(), false);
  a.on('error', listener);
  assert.strictEqual(hasExceptionHandler(), true);
  // Removing a listener that was not counted does not change the count.
  b.removeAllListeners('newListener');
  b.on('error', listener);
  b.removeListener('error', listener);
  assert.strictEqual(hasExceptionHandler(), true);
  a.removeAllListeners('error');
  assert.strictEqual(hasExceptionHandler(), false);
}

// A domain with an 'error' listener can be collected once it is unused.
function createUnusedDomain() {
  const d = domain.create();
  d.on('error', common.mustNotCall());
  d.run(() => {});
  return new WeakRef(d);
}

// A domain that is only referenced by a pending callback still handles errors.
function createPendingDomain() {
  const d = domain.create();
  d.on('error', common.mustCall((err) => {
    assert.strictEqual(err.message, 'expected');
  }));
  const { promise, resolve } = Promise.withResolvers();
  d.run(common.mustCall(async () => {
    await promise;
    process.nextTick(() => {
      throw new Error('expected');
    });
  }));
  return { ref: new WeakRef(d), resolve };
}

(async () => {
  const unused = createUnusedDomain();
  await gcUntil('domain is collected', () => unused.deref() === undefined);

  const pending = createPendingDomain();
  for (let i = 0; i < 3; i++) {
    await nextTurn();
    global.gc();
  }
  assert.notStrictEqual(pending.ref.deref(), undefined);
  pending.resolve();
})().then(common.mustCall());
