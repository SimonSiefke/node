'use strict';

const common = require('../common');
const assert = require('assert');
const { PassThrough, Readable } = require('stream');

const events = ['close', 'drain', 'error', 'finish', 'unpipe'];
const count = (stream) => events.map((event) => stream.listenerCount(event));

// A destroyed source is removed from a destination that is still in use.
{
  const dest = new PassThrough();
  const before = count(dest);
  const src = new Readable({ read() {} });
  src.pipe(dest);
  dest.on('unpipe', common.mustCall((stream) => {
    assert.strictEqual(stream, src);
  }));
  src.destroy();
  src.on('close', common.mustCall(() => {
    dest.removeAllListeners('unpipe');
    assert.deepStrictEqual(count(dest), before);
    assert.strictEqual(dest.destroyed, false);
    assert.strictEqual(dest.writableEnded, false);
  }));
}

// The same is true when the source is destroyed while waiting for 'drain'.
{
  const dest = new PassThrough({ highWaterMark: 1 });
  const before = count(dest);
  const src = new Readable({ read() {} });
  src.pipe(dest);
  src.push('abc');
  setImmediate(common.mustCall(() => {
    assert.strictEqual(dest.listenerCount('drain'), before[1] + 1);
    src.destroy();
    src.on('close', common.mustCall(() => {
      assert.deepStrictEqual(count(dest), before);
    }));
  }));
}

// A source that ends still ends the destination.
{
  const dest = new PassThrough();
  Readable.from(['a', 'b']).pipe(dest);
  dest.setEncoding('utf8');
  let data = '';
  dest.on('data', (chunk) => { data += chunk; });
  dest.on('end', common.mustCall(() => assert.strictEqual(data, 'ab')));
}

// A source that emits 'close' early without being destroyed still delivers its
// data.
{
  const dest = new PassThrough();
  const src = new Readable({ read() {} });
  src.pipe(dest);
  src.push('ab');
  src.push(null);
  src.emit('close');
  dest.setEncoding('utf8');
  let data = '';
  dest.on('data', (chunk) => { data += chunk; });
  dest.on('end', common.mustCall(() => assert.strictEqual(data, 'ab')));
}
