'use strict';

const common = require('../common');
const assert = require('assert');
const net = require('net');
const { PassThrough, Readable, Writable } = require('stream');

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

// An ended source is only unpiped when the destination has finished, also when
// the source closes earlier.
{
  let finish;
  const dest = new Writable({
    write(chunk, encoding, callback) { callback(); },
    final(callback) { finish = callback; },
  });
  const src = Readable.from(['a']);
  src.pipe(dest);
  dest.on('unpipe', common.mustCall(() => {
    assert.strictEqual(dest.writableFinished, true);
  }));
  src.on('close', common.mustCall(() => setImmediate(common.mustCall(() => {
    assert.strictEqual(src._readableState.pipes.length, 1);
    finish();
  }))));
}

// The source does not keep a listener for a destination that is not used
// anymore.
{
  const src = new Readable({ read() {} });
  const before = src.listenerCount('close');
  const dest = new PassThrough();
  src.pipe(dest);
  src.unpipe(dest);
  assert.strictEqual(src.listenerCount('close'), before);
}

// A source that is used again is still piped to its destinations, except to
// those that were unpiped or destroyed in the meantime.
{
  const src = new Readable({ read() {} });
  const dest = new PassThrough();
  const unpiped = new PassThrough();
  const destroyed = new PassThrough();
  src.pipe(dest, { end: false });
  src.pipe(unpiped);
  src.pipe(destroyed);
  src.destroy();
  // The source closes again after it ended.
  src.once('close', common.mustCall(() => {
    assert.strictEqual(src._readableState.pipes.length, 0);
    src.unpipe(unpiped);
    destroyed.destroy();
    src._undestroy();
    assert.deepStrictEqual(src._readableState.pipes, [dest]);
    src.push('a');
    src.push(null);
    src.on('end', common.mustCall(() => {
      assert.strictEqual(dest.read().toString(), 'a');
      assert.strictEqual(dest.writableEnded, false);
      assert.strictEqual(unpiped.read(), null);
    }));
  }));
}

// `unpipe()` without a destination also applies to a closed source.
{
  const src = new Readable({ read() {} });
  src.pipe(new PassThrough());
  src.destroy();
  src.on('close', common.mustCall(() => {
    src.unpipe();
    src._undestroy();
    assert.strictEqual(src._readableState.pipes.length, 0);
  }));
}

// A pipe that is created in an earlier 'close' listener is not removed.
{
  const src = new Readable({ read() {} });
  const dest = new PassThrough();
  src.on('close', common.mustCall(() => {
    src.unpipe(dest);
    src.pipe(dest);
    setImmediate(common.mustCall(() => {
      assert.deepStrictEqual(src._readableState.pipes, [dest]);
    }));
  }));
  src.pipe(dest);
  src.destroy();
}

// A socket that reconnects still writes to its destination once, no matter when
// it reconnects and when the 'close' listener was added.
for (const listenFirst of [true, false]) {
  for (const connect of [(callback) => callback(), setImmediate]) {
    let connections = 0;
    const server = net.createServer(common.mustCall((connection) => {
      connection.on('error', () => {});
      if (++connections === 2) {
        connection.end('hello');
        server.close();
      }
    }, 2));
    server.listen(0, common.mustCall(() => {
      const { port } = server.address();
      const dest = new PassThrough();
      const socket = new net.Socket();
      const onclose = common.mustCall(() => {
        connect(() => socket.connect(port));
      });
      if (listenFirst) socket.once('close', onclose);
      socket.pipe(dest);
      if (!listenFirst) socket.once('close', onclose);
      socket.connect(port);
      socket.once('connect', common.mustCall(() => socket.destroy()));
      let data = '';
      dest.setEncoding('utf8');
      dest.on('data', (chunk) => { data += chunk; });
      dest.on('end', common.mustCall(() => {
        assert.strictEqual(data, 'hello');
      }));
    }));
  }
}
