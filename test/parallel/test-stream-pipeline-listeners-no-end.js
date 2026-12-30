'use strict';

const common = require('../common');
const assert = require('assert');
const { PassThrough, Readable } = require('stream');
const { pipeline } = require('stream/promises');

// When the last stream is readable, pipeline() must not leave listeners on it,
// so that it can be reused with `end: false`.
const sink = new PassThrough();
sink.resume();

function countListeners() {
  return sink.eventNames().map((name) => [name, sink.listenerCount(name)]);
}

(async () => {
  const expected = countListeners();
  for (let i = 0; i < 3; i++) {
    await pipeline(Readable.from(['a']), sink, { end: false });
    assert.deepStrictEqual(countListeners(), expected);
  }

  // Some streams can be used again after they closed, for example a net.Socket.
  await pipeline(Readable.from(['a']), sink);
  assert.deepStrictEqual(countListeners(), expected);
})().then(common.mustCall());
