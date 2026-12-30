// Flags: --experimental-stream-iter --expose-gc
'use strict';

// A consumer that stops while the source is read must be released, even if the
// read never completes.

const common = require('../common');
const assert = require('assert');
const { onGC, gcUntil } = require('../common/gc');
const { share } = require('stream/iter');

const count = 10;

(async () => {
  const shared = share({
    [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }),
  });
  // Keeps the read of the source pending.
  shared.pull()[Symbol.asyncIterator]().next();

  let released = 0;
  async function startAndAbort() {
    const controller = new AbortController();
    const transform = (chunks) => chunks;
    onGC(transform, { ongc: () => released++ });
    const iterator = shared.pull(transform, { signal: controller.signal })[Symbol.asyncIterator]();
    const read = iterator.next();
    await new Promise(setImmediate);
    controller.abort();
    await assert.rejects(read, { name: 'AbortError' });
  }
  for (let i = 0; i < count; i++) {
    await startAndAbort();
  }
  assert.strictEqual(shared.consumerCount, 1);
  await gcUntil('consumers are released', () => released === count);
})().then(common.mustCall());

// A consumer that stops does not affect another one that waits for the source.
(async () => {
  const { promise, resolve } = Promise.withResolvers();
  const shared = share((async function* () {
    yield 'a';
    await promise;
    yield 'b';
  })());
  const [stopped, waiting] = [shared.pull(), shared.pull()].map((pull) => pull[Symbol.asyncIterator]());
  await stopped.next();
  await waiting.next();
  const read = waiting.next();
  await new Promise(setImmediate);
  await stopped.return();
  resolve();
  const { value: [chunk] } = await read;
  assert.strictEqual(Buffer.from(chunk).toString(), 'b');
})().then(common.mustCall());
