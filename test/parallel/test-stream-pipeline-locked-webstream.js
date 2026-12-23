'use strict';

// pipeline() should fail and release its other streams if a web stream is locked.

const common = require('../common');
const assert = require('assert');
const { EventEmitter, on } = require('events');
const { Duplex, PassThrough, Readable, Writable, pipeline } = require('stream');
const { pipeline: pipelinePromise } = require('stream/promises');

// Errors that are thrown in the hooks of web streams are not reported.
const reasons = [];
const isLockedError = { code: 'ERR_INVALID_STATE' };

function lock(stream) {
  stream.writable.getWriter();
  return stream;
}

function createSource() {
  const source = Readable.from(['a', 'b']);
  source.on('close', common.mustCall());
  return source;
}

function createWebSource() {
  return new ReadableStream({
    pull(controller) {
      controller.enqueue('a');
    },
    cancel: common.mustCall((reason) => {
      reasons.push(reason);
    }),
  });
}

function createWebDestination() {
  return new WritableStream({
    close: common.mustNotCall(),
    abort: common.mustCall((reason) => {
      reasons.push(reason);
    }),
  });
}

async function* passThrough(source) {
  yield* source;
}

function testLocked(...streams) {
  pipeline(...streams, common.mustCall((err) => {
    assert.throws(() => { throw err; }, isLockedError);
    for (const stream of streams) {
      if (stream instanceof Readable || stream instanceof Writable) {
        assert.strictEqual(stream.destroyed, true);
      }
    }
  }));
}

// The destination is locked.
testLocked(createSource(), lock(new TransformStream()).writable);
testLocked(createWebSource(), lock(new TransformStream()).writable);

// There are other stages before the locked destination.
testLocked(createSource(), { readable: createWebSource(), writable: new WritableStream() },
           lock(new TransformStream()).writable);
testLocked(createSource(), new TransformStream(), lock(new TransformStream()).writable);
testLocked(createWebSource(), new TransformStream(), lock(new TransformStream()).writable);
testLocked(createWebSource(), passThrough, lock(new TransformStream()).writable);
testLocked(createSource(), new TransformStream(), passThrough, lock(new TransformStream()).writable);

// An iterator is closed.
{
  const emitter = new EventEmitter();
  testLocked(on(emitter, 'data'), lock(new TransformStream()).writable);
  assert.strictEqual(emitter.listenerCount('data'), 0);
}

// A stream in the middle is locked.
testLocked(createSource(), lock(new TransformStream()), new PassThrough());
testLocked(createWebSource(), lock(new TransformStream()), createWebDestination());
testLocked(createSource(), lock(new TransformStream()), passThrough);
testLocked(createSource(), lock(Duplex.toWeb(new PassThrough(), { readableType: 'bytes' })), new PassThrough());

// The last stream is not ended if `end` is false.
{
  const destination = new PassThrough();
  assert.rejects(
    pipelinePromise(createSource(), lock(new TransformStream()), destination, { end: false }),
    isLockedError,
  ).then(common.mustCall(() => {
    assert.strictEqual(destination.destroyed, false);
  }));
}

// A pipeline that already uses the stream is not affected.
{
  const transform = new TransformStream();
  const chunks = [];
  const destination = new Writable({
    objectMode: true,
    write(chunk, encoding, callback) {
      chunks.push(chunk);
      callback();
    },
  });
  pipeline(createSource(), transform, destination, common.mustSucceed(() => {
    assert.deepStrictEqual(chunks, ['a', 'b']);
  }));
  testLocked(createSource(), transform, new PassThrough());
}

// Locked streams still work for the owner of the lock.
{
  const transforms = [new TransformStream(), new TransformStream()];
  const writers = transforms.map((transform) => transform.writable.getWriter());
  testLocked(createSource(), ...transforms, new PassThrough());
  transforms.forEach((transform, i) => {
    writers[i].write('a').then(common.mustCall());
    transform.readable.getReader().read().then(common.mustCall(({ value }) => {
      assert.strictEqual(value, 'a');
    }));
  });
}

// The stream gets locked while the pipeline is started.
{
  const { writable } = new TransformStream();
  const source = new PassThrough();
  source.on('close', common.mustCall());
  pipeline(() => {
    writable.getWriter();
    return source;
  }, writable, common.mustCall((err) => {
    assert.throws(() => { throw err; }, isLockedError);
    assert.strictEqual(source.destroyed, true);
  }));
}

process.on('exit', () => {
  assert.strictEqual(reasons.length, 6);
  for (const reason of reasons) {
    assert.throws(() => { throw reason; }, isLockedError);
  }
});
