'use strict';

// pipeline() should fail and release all streams if a web stream is locked.

const common = require('../common');
const assert = require('assert');
const { PassThrough, Readable, pipeline } = require('stream');

function createLocked() {
  const stream = new TransformStream();
  stream.writable.getWriter();
  return stream;
}

function createWebSource() {
  return new ReadableStream({
    pull(controller) {
      controller.enqueue('a');
    },
    cancel: common.mustCall((err) => {
      assert.strictEqual(err.code, 'ERR_INVALID_STATE');
    }),
  });
}

const isLockedError = common.mustCall((err) => {
  assert.strictEqual(err.code, 'ERR_INVALID_STATE');
}, 7);

// The destination is locked.
{
  const source = new PassThrough();
  source.on('close', common.mustCall());
  pipeline(source, createLocked().writable, common.mustCall((err) => {
    isLockedError(err);
    assert.strictEqual(source.destroyed, true);
  }));
}

pipeline(createWebSource(), createLocked().writable, isLockedError);

{
  const source = new PassThrough();
  source.on('close', common.mustCall());
  pipeline(() => source, createLocked().writable, isLockedError);
}

// The destination is locked, and there is a transform stream before it.
{
  const source = Readable.from(['a', 'b']);
  source.on('close', common.mustCall());
  pipeline(source, new TransformStream(), createLocked().writable, isLockedError);
}

pipeline(createWebSource(), new TransformStream(), createLocked().writable, isLockedError);

// A transform stream in the middle is locked.
{
  const source = new PassThrough();
  const destination = new PassThrough();
  pipeline(source, createLocked(), destination, common.mustCall((err) => {
    isLockedError(err);
    assert.strictEqual(source.destroyed, true);
    assert.strictEqual(destination.destroyed, true);
  }));
}

{
  const destination = new WritableStream({
    abort: common.mustCall((err) => {
      assert.strictEqual(err.code, 'ERR_INVALID_STATE');
    }),
  });
  pipeline(createWebSource(), createLocked(), destination, isLockedError);
}
