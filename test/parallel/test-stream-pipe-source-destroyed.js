'use strict';

const common = require('../common');
const assert = require('assert');
const net = require('net');
const { PassThrough, Readable, Stream, Writable } = require('stream');
const { inspect } = require('util');

const events = ['close', 'drain', 'error', 'finish', 'unpipe'];
const count = (stream) => events.map((event) => stream.listenerCount(event));

// `pipe()` must not change what a source does that is destroyed, closed or used
// again. The garbage collection is tested in test-stream-pipe-source-gc.js.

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
// data, also when it waits for 'drain' at that time.
{
  const dest = new PassThrough({ highWaterMark: 1 });
  const src = new Readable({ read() {} });
  src.pipe(dest);
  src.push('ab');
  setImmediate(common.mustCall(() => {
    assert.strictEqual(dest.writableNeedDrain, true);
    src.push('cd');
    src.push(null);
    src.emit('close');
    dest.setEncoding('utf8');
    let data = '';
    dest.on('data', (chunk) => { data += chunk; });
    dest.on('end', common.mustCall(() => assert.strictEqual(data, 'abcd')));
  }));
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

// Destroys `src`, calls `whenClosed`, uses `src` again later, pushes 'a' and
// calls `callback` when it was written.
function reuse(src, whenClosed, callback) {
  src.destroy();
  src.once('close', common.mustCall(() => {
    whenClosed();
    setImmediate(common.mustCall(() => {
      src._undestroy();
      src.push('a');
      setImmediate(callback);
    }));
  }));
}

function readText(stream) {
  let text = '';
  for (let chunk; (chunk = stream.read()) !== null;) text += chunk;
  return text;
}

// A source that is used again is still piped to its destinations, except to
// those that were unpiped or that ended in the meantime.
{
  const src = new Readable({ read() {} });
  const dest = new PassThrough();
  const unpiped = new PassThrough();
  const destroyed = new PassThrough();
  const ended = new PassThrough();
  const reopened = new PassThrough();
  const legacy = new Stream();
  legacy.writable = true;
  legacy.write = common.mustNotCall();
  legacy.end = () => { legacy.writable = false; legacy.emit('finish'); };
  const failed = new Writable({
    autoDestroy: false,
    write(chunk, encoding, callback) { callback(new Error('failed')); },
  });
  failed.on('error', common.mustCall());

  const dests = [dest, unpiped, destroyed, ended, reopened, legacy, failed];
  const before = dests.map(count);
  for (const stream of dests) {
    src.pipe(stream);
    stream.on('unpipe', stream === dest ?
      common.mustNotCall() :
      common.mustCall((source) => assert.strictEqual(source, src)));
  }
  const piped = count(dest);

  reuse(src, common.mustCall(() => {
    src.unpipe(unpiped);
    destroyed.destroy();
    ended.end();
    reopened.destroy();
    reopened._undestroy();
    legacy.end();
    failed.write('x');
  }), common.mustCall(() => {
    assert.deepStrictEqual(src._readableState.pipes, [dest]);
    assert.strictEqual(src.listenerCount('data'), 1);
    assert.deepStrictEqual(count(dest), piped);
    for (let i = 1; i < dests.length; i++) {
      dests[i].removeAllListeners('unpipe');
      assert.deepStrictEqual(count(dests[i]), before[i]);
    }
    assert.strictEqual(readText(dest), 'a');

    // The same works a second time.
    reuse(src, () => {}, common.mustCall(() => {
      assert.strictEqual(readText(dest), 'a');
      assert.deepStrictEqual(count(dest), piped);
      // The source still ends the destination.
      src.push(null);
      dest.resume();
      dest.on('end', common.mustCall());
      dest.removeAllListeners('unpipe');
    }));
  }));
}

// `unpipe()` also applies to a closed source.
for (const all of [true, false]) {
  const src = new Readable({ read() {} });
  const dest = new PassThrough();
  src.pipe(dest);
  dest.on('unpipe', common.mustCall());
  reuse(src, common.mustCall(() => {
    src.unpipe(all ? undefined : dest);
    assert.strictEqual(src.listenerCount('data'), 0);
  }), common.mustCall(() => {
    assert.strictEqual(src._readableState.pipes.length, 0);
    assert.strictEqual(readText(dest), '');
    assert.strictEqual(dest.listenerCount('finish'),
                       new PassThrough().listenerCount('finish'));
  }));
}

// A source that waits for 'drain' continues when it is used again.
for (const others of [0, 1]) {
  const src = new Readable({ read() {} });
  const dest = new PassThrough({ highWaterMark: 1 });
  src.pipe(dest);
  for (let i = 0; i < others; i++) src.pipe(new PassThrough());
  src.push('abc');
  setImmediate(common.mustCall(() => {
    assert.strictEqual(dest.writableNeedDrain, true);
    reuse(src, () => {}, common.mustCall(() => {
      let data = '';
      dest.on('data', (chunk) => { data += chunk; });
      dest.on('end', common.mustCall(() => assert.strictEqual(data, 'abca')));
      src.push(null);
    }));
  }));
}

// A destination that drains while the source is closed is not waited for anymore.
{
  const src = new Readable({ read() {} });
  const first = new PassThrough({ highWaterMark: 1 });
  const second = new PassThrough({ highWaterMark: 1 });
  src.pipe(first);
  src.pipe(second);
  src.push('abc');
  setImmediate(common.mustCall(() => {
    src.destroy();
    src.once('close', common.mustCall(() => {
      first.resume();
      first.once('drain', common.mustCall(() => {
        src._undestroy();
        src.push('d');
        let data = '';
        second.on('data', (chunk) => { data += chunk; });
        second.on('end', common.mustCall(() => {
          assert.strictEqual(data, 'abcd');
        }));
        src.push(null);
      }));
    }));
  }));
}

// `unpipe()` removes all listeners of a source that waits for 'drain'.
{
  const src = new Readable({ read() {} });
  const dest = new PassThrough({ highWaterMark: 1 });
  const before = count(dest);
  src.pipe(dest);
  src.push('abc');
  setImmediate(common.mustCall(() => {
    assert.strictEqual(dest.listenerCount('drain'), 1);
    src.unpipe(dest);
    assert.deepStrictEqual(count(dest), before);
  }));
}

// Without its 'unpipe' listener, a destination still gets data after `unpipe()`.
{
  const src = new Readable({ read() {} });
  const dest = new PassThrough({ highWaterMark: 1 });
  src.pipe(dest);
  dest.removeAllListeners('unpipe');
  reuse(src, common.mustCall(() => {
    src.unpipe(dest);
    src.resume();
  }), common.mustCall(() => {
    assert.strictEqual(dest.writableNeedDrain, true);
    let data = '';
    dest.on('data', (chunk) => { data += chunk; });
    dest.on('end', common.mustCall(() => assert.strictEqual(data, 'ab')));
    src.push('b');
    src.push(null);
  }));
}

// Every stream of a chain is only shown once.
{
  const streams = Array.from({ length: 8 }, () => new PassThrough());
  for (let i = 1; i < streams.length; i++) streams[i - 1].pipe(streams[i]);
  const text = inspect(streams[0], { depth: null });
  assert.strictEqual(text.split('awaitDrainWriters:').length - 1, streams.length);
}

// A source that was paused stays paused.
{
  const src = new Readable({ read() {} });
  src.pipe(new PassThrough());
  setImmediate(common.mustCall(() => {
    src.pause();
    reuse(src, () => {}, common.mustCall(() => {
      assert.strictEqual(src.isPaused(), true);
    }));
  }));
}

// The same destination can be piped twice.
{
  const src = new Readable({ read() {} });
  const dest = new PassThrough();
  src.pipe(dest);
  src.pipe(dest);
  reuse(src, () => {}, common.mustCall(() => {
    assert.strictEqual(readText(dest), 'aa');
    src.unpipe(dest);
    assert.strictEqual(src.listenerCount('data'), 1);
    src.unpipe(dest);
    assert.strictEqual(src.listenerCount('data'), 0);
  }));
}

// Data is written once when the listeners of the source or of the destination
// were removed.
for (const resetSource of [true, false]) {
  const src = new Readable({ read() {} });
  const dest = new PassThrough();
  src.pipe(dest);
  if (!resetSource) dest.removeAllListeners();
  reuse(src, common.mustCall(() => {
    if (resetSource) {
      src.removeAllListeners();
      src.pipe(dest);
    }
  }), common.mustCall(() => {
    assert.strictEqual(readText(dest), 'a');
  }));
}

// When the destination was opened again and piped again, only the old pipe is
// removed.
{
  const src = new Readable({ read() {} });
  const dest = new PassThrough();
  src.pipe(dest);
  const piped = count(dest);
  src.destroy();
  src.once('close', common.mustCall(() => {
    dest.destroy();
    dest.once('close', common.mustCall(() => {
      dest._undestroy();
      src.pipe(dest);
      src._undestroy();
      assert.strictEqual(src.listenerCount('data'), 1);
      assert.deepStrictEqual(count(dest), piped);
      assert.deepStrictEqual(src._readableState.pipes, [dest]);
    }));
  }));
}

// A source keeps flowing when its only destination closed in the meantime, so
// that it can still end.
{
  const src = new Readable({ read() {} });
  const dest = new PassThrough();
  src.pipe(dest);
  setImmediate(common.mustCall(() => {
    reuse(src, common.mustCall(() => dest.destroy()), common.mustCall(() => {
      assert.strictEqual(src._readableState.pipes.length, 0);
      src.push(null);
      src.on('end', common.mustCall());
    }));
  }));
}

// A source that waits for a destination continues with the others when that one is
// destroyed, no matter when they were piped.
for (const later of [true, false]) {
  const src = new Readable({ read() {} });
  const full = new PassThrough({ highWaterMark: 1 });
  const dest = new PassThrough();
  src.pipe(full);
  if (!later) src.pipe(dest);
  src.push('abc');
  setImmediate(common.mustCall(() => {
    assert.strictEqual(full.writableNeedDrain, true);
    src.destroy();
    src.once('close', common.mustCall(() => {
      full.destroy();
      if (later) src.pipe(dest);
      src._undestroy();
      src.push('d');
      setImmediate(common.mustCall(() => {
        assert.strictEqual(readText(dest), later ? 'd' : 'abcd');
        assert.deepStrictEqual(src._readableState.pipes, [dest]);
      }));
    }));
  }));
}

// A source whose listeners were removed is still unpiped from old destinations.
{
  const src = new Readable({ read() {} });
  const old = new PassThrough();
  const dest = new PassThrough();
  src.pipe(old);
  reuse(src, common.mustCall(() => {
    src.removeAllListeners();
    old.destroy();
    src.pipe(dest);
  }), common.mustCall(() => {
    assert.strictEqual(readText(dest), 'a');
    assert.deepStrictEqual(src._readableState.pipes, [dest]);
  }));
}

// An 'end' that is already scheduled still ends the destination.
{
  const dest = new PassThrough();
  const src = new Readable({
    read() {},
    destroy(error, callback) {
      this.emit('close');
      callback(error);
    },
  });
  src.pipe(dest);
  setImmediate(common.mustCall(() => {
    src.push('a');
    src.push(null);
    src.destroy();
    setImmediate(common.mustCall(() => {
      assert.strictEqual(dest.writableEnded, true);
    }));
  }));
}

// A source can be destroyed after `pipe()` failed.
{
  const src = new Readable({ read() {} });
  assert.throws(() => src.pipe({}), TypeError);
  src.destroy();
  src.on('close', common.mustCall());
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

// A socket with the `onread` option can also reconnect when it is piped.
{
  let connections = 0;
  const server = net.createServer(common.mustCall((connection) => {
    connection.on('error', () => {});
    if (++connections === 2) {
      connection.end();
      server.close();
    }
  }, 2));
  server.listen(0, '127.0.0.1', common.mustCall(() => {
    const { port } = server.address();
    const socket = new net.Socket({
      onread: { buffer: Buffer.alloc(16), callback() {} },
    });
    socket.pipe(new PassThrough());
    socket.connect(port, '127.0.0.1');
    socket.once('connect', common.mustCall(() => {
      socket.destroy();
      socket.once('close', common.mustCall(() => {
        socket.connect(port, '127.0.0.1');
        socket.once('connect', common.mustCall());
      }));
    }));
  }));
}
