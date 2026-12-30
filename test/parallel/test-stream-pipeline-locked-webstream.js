'use strict';

// pipeline() should fail and release its other streams if a web stream is locked.

const common = require('../common');
const assert = require('assert');
const { EventEmitter, on } = require('events');
const { Duplex, PassThrough, Readable, Writable, pipeline } = require('stream');
const { pipeline: pipelinePromise } = require('stream/promises');
const { setTimeout } = require('timers/promises');

// Errors that are thrown in the hooks of web streams are not reported.
const reasons = [];
const unexpected = [];
const results = [];
let finishedFunctions = 0;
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
    close: () => unexpected.push('close'),
    abort: common.mustCall((reason) => {
      reasons.push(reason);
    }),
  });
}

async function* passThrough(source) {
  yield* source;
}

async function* generate() {
  yield* ['a', 'b'];
}

function createFiniteWebSource() {
  return new ReadableStream({
    start(controller) {
      controller.enqueue('a');
      controller.enqueue('b');
      controller.close();
    },
  });
}

// Reads all chunks before it returns some, like a function that writes a file.
async function* readLater(source) {
  await setTimeout(1);
  const chunks = [];
  try {
    for await (const chunk of source) {
      chunks.push(chunk);
    }
    results.push(chunks.join(''));
  } catch (err) {
    results.push(err.code);
    throw err;
  }
  yield* chunks;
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
testLocked(createSource(), { readable: createWebSource(), writable: createWebDestination() },
           lock(new TransformStream()).writable);
testLocked(createSource(), new TransformStream(), lock(new TransformStream()).writable);
testLocked(createWebSource(), new TransformStream(), lock(new TransformStream()).writable);
testLocked(createWebSource(), passThrough, lock(new TransformStream()).writable);
testLocked(createSource(), new TransformStream(), passThrough, lock(new TransformStream()).writable);

// All streams that the pipeline writes to are aborted.
testLocked(createSource(), { readable: new ReadableStream(), writable: createWebDestination() },
           { readable: new ReadableStream(), writable: createWebDestination() },
           lock(new TransformStream()).writable);

// A function returns a stream that reads from the source.
testLocked(new ReadableStream({ cancel: common.mustCall() }),
           (source) => source.pipeThrough(new TransformStream()),
           lock(new TransformStream()).writable);
testLocked(createSource(), (source) => source.compose(passThrough), lock(new TransformStream()).writable);

{
  const source = new ReadableStream({ cancel: common.mustCall() });
  testLocked(() => source, (source) => source.pipeThrough(new TransformStream()),
             lock(new TransformStream()).writable);
}

{
  const returned = new PassThrough();
  returned.on('close', common.mustCall());
  testLocked(createSource(), (source) => source.pipe(returned), lock(new TransformStream()).writable);
}

// An iterator is closed.
{
  const emitter = new EventEmitter();
  pipeline(on(emitter, 'data'), lock(new TransformStream()).writable, common.mustCall((err) => {
    assert.throws(() => { throw err; }, isLockedError);
    assert.strictEqual(emitter.listenerCount('data'), 0);
  }));
}

// It is also closed if it is passed to a function that has not started.
{
  const emitter = new EventEmitter();
  pipeline(on(emitter, 'data'), passThrough, passThrough, lock(new TransformStream()).writable,
           common.mustCall((err) => {
             assert.throws(() => { throw err; }, isLockedError);
             assert.strictEqual(emitter.listenerCount('data'), 0);
           }));
}

// A function before the locked stream gets an error or all chunks, but never a
// normal end without them.
testLocked(createFiniteWebSource(), readLater, new TransformStream(), lock(new TransformStream()).writable);
testLocked(createSource(), new TransformStream(), readLater, new PassThrough(),
           lock(new TransformStream()).writable);
testLocked(generate, readLater, new PassThrough(), lock(new TransformStream()).writable);
testLocked(generate(), readLater, new TransformStream(), lock(new TransformStream()).writable);
testLocked(generate, passThrough, readLater, passThrough, new PassThrough(),
           lock(new TransformStream()).writable);

// The function starts to read immediately and returns something else.
function readAhead(returned) {
  return common.mustCall((source) => {
    readLater(source).next().then(common.mustCall());
    return returned;
  });
}
testLocked(generate, readAhead(new PassThrough()), lock(new TransformStream()).writable);
testLocked(generate, readAhead(new ReadableStream()), lock(new TransformStream()).writable);
testLocked(generate, readAhead(generate()), lock(new TransformStream()).writable);
testLocked(generate(), readLater, readAhead(generate()), passThrough, lock(new TransformStream()).writable);

// The function returns its source.
testLocked(createSource(), (source) => source, lock(new TransformStream()).writable);
testLocked(createWebSource(), (source) => source, lock(new TransformStream()).writable);
{
  const emitter = new EventEmitter();
  pipeline(on(emitter, 'data'), (source) => source, lock(new TransformStream()).writable, common.mustCall((err) => {
    assert.throws(() => { throw err; }, isLockedError);
    assert.strictEqual(emitter.listenerCount('data'), 0);
  }));
}

// A stream in the middle is locked.
testLocked(createSource(), lock(new TransformStream()), new PassThrough());
testLocked(createWebSource(), lock(new TransformStream()), createWebDestination());
testLocked(createSource(), lock(new TransformStream()), passThrough);
testLocked(createSource(), lock(Duplex.toWeb(new PassThrough(), { readableType: 'bytes' })), new PassThrough());

// A function that reads from the locked stream ends.
for (const stream of [
  new TransformStream(),
  { readable: new ReadableStream(), writable: new WritableStream() },
]) {
  testLocked(createSource(), lock(stream), common.mustCall((source) => {
    return assert.rejects(source.getReader().read(), isLockedError).then(common.mustCall());
  }));
}

// It can also use a reader for bytes.
testLocked(createSource(), lock(new TransformStream()), common.mustCall((source) => {
  const reader = source.getReader({ mode: 'byob' });
  return assert.rejects(reader.read(new Uint8Array(1)), isLockedError).then(common.mustCall());
}));

// A function that starts to read later gets the error too.
for (const stages of [[], [new TransformStream()]]) {
  testLocked(createSource(), lock(new TransformStream()), ...stages, common.mustCall(async (source) => {
    await setTimeout(1);
    await assert.rejects((source.readable ?? source).getReader().read(), isLockedError);
    finishedFunctions++;
  }));
}

testLocked(createSource(), lock(new TransformStream()), passThrough, common.mustCall(async (source) => {
  await assert.rejects(readLater(source).next(), isLockedError);
  finishedFunctions++;
}));

// A Node.js stream that a later function returns is destroyed.
{
  const returned = new PassThrough();
  returned.on('close', common.mustCall());
  testLocked(createSource(), lock(new TransformStream()), () => returned, new PassThrough());
}

// A locked pair in the middle is destroyed, although it has data to read.
for (const readableType of [undefined, 'bytes']) {
  const duplex = new Duplex({
    read() { setImmediate(() => this.push('a')); },
    write(chunk, encoding, callback) { callback(); },
  });
  duplex.on('close', common.mustCall());
  testLocked(createSource(), lock(Duplex.toWeb(duplex, { readableType })), common.mustCall(async (source) => {
    await assert.rejects(source.getReader().read(), isLockedError);
    finishedFunctions++;
  }));
}

// The owner of a separate writable side can still write to it.
{
  const chunks = [];
  const pair = {
    readable: new ReadableStream(),
    writable: new WritableStream({ write(chunk) { chunks.push(chunk); } }),
  };
  const writer = pair.writable.getWriter();
  pipeline(createSource(), pair, new PassThrough(), common.mustCall((err) => {
    assert.throws(() => { throw err; }, isLockedError);
    setImmediate(common.mustCall(() => {
      writer.write('a').then(common.mustCall(() => {
        assert.deepStrictEqual(chunks, ['a']);
      }));
    }));
  }));
}

// The owner of a locked last stream can still use it.
{
  const stream = new TransformStream();
  const writer = stream.writable.getWriter();
  const returned = pipeline(createSource(), stream, common.mustCall((err) => {
    assert.throws(() => { throw err; }, isLockedError);
    assert.strictEqual(returned, stream);
    setImmediate(common.mustCall(() => {
      writer.write('a').then(common.mustCall());
      stream.readable.getReader().read().then(common.mustCall(({ value }) => {
        assert.strictEqual(value, 'a');
      }));
    }));
  }));
}

// A write that waits for a reader is rejected.
{
  const stream = new TransformStream();
  const writer = stream.writable.getWriter();
  assert.rejects(writer.write('a'), isLockedError).then(common.mustCall());
  setImmediate(common.mustCall(() => {
    testLocked(createSource(), stream, new PassThrough());
  }));
}

// The destination is aborted, also if the pipeline is started in a microtask
// and the locked stream has already ended.
{
  const stream = new TransformStream();
  pipelinePromise(createSource(), stream, new WritableStream()).then(common.mustCall(() => {
    testLocked(createSource(), stream, createWebDestination());
  }));
}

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

// Whoever reads from the last stream gets the error.
{
  const destination = new TransformStream();
  testLocked(createSource(), lock(new TransformStream()), destination);
  assert.rejects(destination.readable.getReader().read(), isLockedError).then(common.mustCall());
}

// The readable side of the last stream is not used by the pipeline.
testLocked(createSource(), lock(new TransformStream()), {
  readable: new ReadableStream({ cancel: () => unexpected.push('cancel') }),
  writable: createWebDestination(),
});

// The writable side of the first stream is not used by the pipeline.
{
  const transform = new TransformStream();
  const writer = transform.writable.getWriter();
  const destination = new PassThrough({ objectMode: true });
  pipeline(transform, destination, common.mustSucceed());
  destination.on('data', common.mustCall((chunk) => assert.strictEqual(chunk, 'a')));
  writer.write('a').then(() => writer.close()).then(common.mustCall());
}

// The stream is not locked anymore when the pipeline uses it.
{
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  pipeline(() => {
    writer.releaseLock();
    return ['a'];
  }, writable, common.mustSucceed());
  readable.pipeTo(new WritableStream()).then(common.mustCall());
}

// The array of streams is used again.
{
  const streams = [createSource(), lock(new TransformStream()).writable];
  pipeline(streams, common.mustCall((err) => {
    assert.throws(() => { throw err; }, isLockedError);
  }));
  streams[0] = new ReadableStream({ cancel: () => unexpected.push('cancel') });
}

// A stream that has already ended is not destroyed, also if the pipeline is
// started in a microtask.
{
  const socket = new Duplex({ read() { this.push(null); }, write() {} });
  socket.resume().on('end', common.mustCall(() => queueMicrotask(common.mustCall(() => {
    pipeline(socket, new PassThrough(), lock(new TransformStream()).writable, common.mustCall((err) => {
      assert.throws(() => { throw err; }, isLockedError);
      assert.strictEqual(socket.destroyed, false);
    }));
  }))));
}

// A stream that is not writable at all.
pipeline(createSource(), new TransformStream().readable, common.mustCall((source) => {
  return assert.rejects(source.getReader().read(), TypeError).then(common.mustCall());
}), common.mustCall((err) => {
  assert.strictEqual(err.name, 'TypeError');
}));
pipeline(createSource(), new TransformStream().readable, new PassThrough(), common.mustCall((err) => {
  assert.strictEqual(err.name, 'TypeError');
}));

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
  assert.deepStrictEqual(unexpected, []);
  assert.strictEqual(finishedFunctions, 5);
  assert.deepStrictEqual(results.sort(), [
    'ERR_INVALID_STATE', 'ERR_INVALID_STATE', 'ERR_INVALID_STATE', 'ab', 'ab', 'ab', 'ab',
    'ab', 'ab', 'ab', 'ab',
  ]);
  // A source that is already being read is canceled without a reason.
  assert.strictEqual(reasons.filter((reason) => reason === undefined).length, 1);
  assert.strictEqual(reasons.filter((reason) => reason?.code === 'ERR_INVALID_STATE').length, 11);
});
