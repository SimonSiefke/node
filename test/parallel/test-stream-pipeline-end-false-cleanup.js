'use strict';

// A destination that is not ended by pipeline() can be used again, so no
// listeners must be left on it.

const common = require('../common');
const assert = require('assert');
const { PassThrough, Readable, Writable } = require('stream');
const { pipeline } = require('stream/promises');

const listeners = (stream) => stream.eventNames().map((name) => [name, stream.listenerCount(name)]);
const fail = () => {
  throw new Error('expected');
};
const createFailing = () => new Readable({
  read() {
    this.destroy(new Error('expected'));
  },
});

async function test(destination, chunks) {
  const before = listeners(destination);
  const end = false;
  const check = common.mustCall(async () => {
    await new Promise(setImmediate);
    assert.deepStrictEqual(listeners(destination), before);
    assert.strictEqual(destination.destroyed, false);
  }, 8);

  await pipeline(Readable.from(['a']), destination, { end });
  await check();
  await pipeline(Readable.from(['b']), new PassThrough(), destination, { end });
  await check();
  await pipeline(async function* () { yield 'c'; }, destination, { end });
  await check();
  await pipeline(ReadableStream.from(['d']), destination, { end });
  await check();

  const error = { message: 'expected' };
  await assert.rejects(pipeline(createFailing(), destination, { end }), error);
  await check();
  await assert.rejects(pipeline(createFailing(), new PassThrough(), destination, { end }), error);
  await check();
  await assert.rejects(pipeline(async function* () { yield 'e'; fail(); }, destination, { end }), error);
  await check();

  const controller = new AbortController();
  const promise = pipeline(new PassThrough(), destination, { end, signal: controller.signal });
  controller.abort();
  await assert.rejects(promise, { name: 'AbortError' });
  await check();

  assert.strictEqual(chunks.join(''), 'abcde');
}

(async () => {
  const written = [];
  await test(new Writable({
    write: common.mustCall((chunk, encoding, callback) => {
      written.push(chunk);
      setImmediate(callback);
    }, 5),
  }), written);

  const read = [];
  await test(new PassThrough().on('data', common.mustCall((chunk) => read.push(chunk), 5)), read);
})().then(common.mustCall());
