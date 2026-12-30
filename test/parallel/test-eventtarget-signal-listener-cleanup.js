// Flags: --expose-internals
'use strict';
const common = require('../common');
const assert = require('node:assert');
const { getAbortAlgorithmCount } = require('internal/abort_controller');

const et = new EventTarget();
const controller = new AbortController();
const { signal } = controller;
const abortListeners = () => getAbortAlgorithmCount(signal);

function handler() {}

et.addEventListener('foo', handler, { signal });
et.removeEventListener('foo', handler);
assert.strictEqual(abortListeners(), 0);

et.addEventListener('foo', common.mustCall(), { signal, once: true });
et.dispatchEvent(new Event('foo'));
assert.strictEqual(abortListeners(), 0);

et.addEventListener('foo', common.mustNotCall(), { signal });
assert.strictEqual(abortListeners(), 1);
controller.abort();
assert.strictEqual(abortListeners(), 0);
et.dispatchEvent(new Event('foo'));

// The signal of a duplicate listener has no effect.
{
  const target = new EventTarget();
  const first = new AbortController();
  const second = new AbortController();
  const listener = common.mustCall(undefined, 2);
  target.addEventListener('foo', listener, { signal: first.signal });
  for (let i = 0; i < 5; i++) {
    target.addEventListener('foo', listener, { signal: first.signal });
    target.addEventListener('foo', listener, { signal: second.signal });
  }
  assert.strictEqual(getAbortAlgorithmCount(first.signal), 1);
  assert.strictEqual(getAbortAlgorithmCount(second.signal), 0);

  target.dispatchEvent(new Event('foo'));
  second.abort();
  target.dispatchEvent(new Event('foo'));
  first.abort();
  target.dispatchEvent(new Event('foo'));
}

// This is also the case if the first listener has no signal.
{
  const target = new EventTarget();
  const controller = new AbortController();
  const listener = common.mustCall();
  target.addEventListener('foo', listener);
  target.addEventListener('foo', listener, { signal: controller.signal });
  assert.strictEqual(getAbortAlgorithmCount(controller.signal), 0);

  controller.abort();
  target.dispatchEvent(new Event('foo'));
}
