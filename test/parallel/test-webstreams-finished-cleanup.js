// Flags: --expose-gc
'use strict';

// The cleanup function of finished() must remove everything that was added to
// a web stream and to the signal.

const common = require('../common');
const assert = require('assert');
const { AsyncLocalStorage } = require('async_hooks');
const { finished } = require('stream');
const { finished: finishedPromise } = require('stream/promises');
const { gcUntil, onGC } = require('../common/gc');

const { signal } = new AbortController();
const pending = () => new ReadableStream({ pull: () => new Promise(() => {}) });
const pendingWritable = () => new WritableStream({ write: () => new Promise(() => {}) });

async function testReleased(name, run) {
  let count = 0;
  const total = 20;
  const ongc = () => { count++; };
  for (let i = 0; i < total; i++) {
    onGC(await run(), { ongc });
  }
  // A few objects can still be on the stack.
  await gcUntil(name, () => count >= total - 2);
}

(async () => {
  // The signal does not keep the stream.
  await testReleased('web stream', () => {
    const stream = pending();
    finished(stream, { signal }, common.mustNotCall())();
    return stream;
  });

  // The stream does not keep the callback.
  for (const stream of [pending(), pendingWritable()]) {
    await testReleased('callback', () => {
      const callback = () => {};
      finished(stream, callback)();
      return callback;
    });
    await testReleased('aborted', common.mustCallAtLeast(async () => {
      const reason = {};
      await assert.rejects(finishedPromise(stream, { signal: AbortSignal.abort(reason), cleanup: true }), {
        name: 'AbortError',
      });
      const controller = new AbortController();
      const promise = finishedPromise(stream, { signal: controller.signal, cleanup: true });
      controller.abort(reason);
      await assert.rejects(promise, { name: 'AbortError' });
      return reason;
    }));
  }
})().then(common.mustCall());

// The callback is not called after cleanup.
{
  const controller = new AbortController();
  const stream = new ReadableStream({ start(c) { c.close(); } });
  finished(stream, common.mustNotCall())();
  finished(stream, { signal: controller.signal }, common.mustNotCall())();
  finished(stream, { signal: AbortSignal.abort() }, common.mustNotCall())();
  controller.abort();
}

// Other callbacks of the same web stream are still called, in their own
// async context.
{
  const storage = new AsyncLocalStorage();
  let controller;
  const stream = new ReadableStream({ start(c) { controller = c; } });
  const calls = [];
  const add = (name) => finished(stream, common.mustSucceed(() => {
    calls.push([name, storage.getStore()]);
  }));
  storage.run(1, () => add('a'));
  finished(stream, common.mustNotCall())();
  storage.run(2, () => add('b'));
  add('c');
  controller.close();
  setImmediate(common.mustCall(() => {
    assert.deepStrictEqual(calls, [['a', 1], ['b', 2], ['c', undefined]]);
    // The stream is closed already.
    add('d');
    setImmediate(common.mustCall(() => assert.deepStrictEqual(calls[3], ['d', undefined])));
  }));
}
