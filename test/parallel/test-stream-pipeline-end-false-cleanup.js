'use strict';

// A destination that is not ended by pipeline() can be used again, so no
// listeners must be added to it by every pipeline.

const common = require('../common');
const assert = require('assert');
const { ServerResponse } = require('http');
const { PassThrough, Readable, Stream, Writable } = require('stream');
const { finished, pipeline } = require('stream/promises');

const end = false;
const error = { message: 'expected' };
const listeners = (stream) => stream.eventNames().map((name) => [name, stream.listenerCount(name)]);
const fail = () => {
  throw new Error('expected');
};
const createFailing = () => new Readable({
  read() {
    this.destroy(new Error('expected'));
  },
});
// Legacy streams have no unpipe().
const createLegacy = (chunk) => {
  const stream = new Stream();
  setImmediate(() => {
    stream.emit('data', chunk);
    stream.emit('end');
  });
  return stream;
};

async function test(destination, chunks) {
  // Errors of a readable destination are not ignored if the pipeline succeeds.
  await pipeline(Readable.from([]), destination, { end });
  assert.strictEqual(destination.listenerCount('error'), destination.readable ? 0 : 1);

  // Otherwise, a single listener stays to ignore errors that are emitted later.
  await assert.rejects(pipeline(createFailing(), destination, { end }), error);
  const before = listeners(destination);
  assert.strictEqual(destination.listenerCount('error'), 1);
  const check = common.mustCallAtLeast(() => {
    assert.deepStrictEqual(listeners(destination), before);
    assert.strictEqual(destination.destroyed, false);
  });

  await pipeline(Readable.from(['a']), destination, { end });
  check();
  await pipeline(Readable.from(['b']), new PassThrough(), destination, { end });
  check();
  await pipeline(async function* () { yield 'c'; }, destination, { end });
  check();
  await pipeline(ReadableStream.from(['d']), destination, { end });
  check();
  await pipeline(createLegacy('e'), destination, { end });
  check();

  await assert.rejects(pipeline(createFailing(), destination, { end }), error);
  check();
  await assert.rejects(pipeline(createFailing(), new PassThrough(), destination, { end }), error);
  check();
  await assert.rejects(pipeline(async function* () { yield 'f'; fail(); }, destination, { end }), error);
  check();

  const controller = new AbortController();
  const promise = pipeline(new PassThrough(), destination, { end, signal: controller.signal });
  controller.abort();
  await assert.rejects(promise, { name: 'AbortError' });
  check();

  destination.end();
  await finished(destination);
  assert.strictEqual(chunks.join(''), 'abcdef');
}

(async () => {
  const written = [];
  await test(new Writable({
    write(chunk, encoding, callback) {
      written.push(chunk);
      setImmediate(callback);
    },
  }), written);

  const read = [];
  await test(new PassThrough().on('data', (chunk) => read.push(chunk)), read);

  // Errors of the last write are ignored. finished() and once() would add their
  // own 'error' listener.
  const failing = new Writable({
    write(chunk, encoding, callback) {
      setImmediate(callback, new Error('expected'));
    },
  });
  await pipeline(Readable.from(['a']), failing, { end });
  await new Promise((resolve) => failing.on('close', resolve));

  // The destination can be destroyed with the error of the pipeline.
  const destroyed = new Writable();
  await assert.rejects(pipeline(createFailing(), destroyed, { end }), error);
  destroyed.destroy(new Error('expected'));
  await new Promise((resolve) => destroyed.on('close', resolve));

  // A failed pipeline is also done if a listener of the user throws.
  const throwing = new Writable();
  throwing.on('unpipe', () => fail());
  process.once('uncaughtException', common.mustCall((err) => assert.strictEqual(err.message, 'expected')));
  await assert.rejects(pipeline(createFailing(), throwing, { end }), error);

  // The last stream can also be a function.
  await pipeline(['a'], async function* (source) { yield* source; }, { end });
  await assert.rejects(pipeline(['a'], async function* () { yield fail(); }, { end }), error);

  // The request of a response does not have to be a stream.
  await pipeline(Readable.from(['a']), new ServerResponse({ method: 'GET' }), { end });
})().then(common.mustCall());
