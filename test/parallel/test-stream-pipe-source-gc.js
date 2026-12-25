// Flags: --expose-gc
'use strict';

// A destination that lives longer than a destroyed source must not keep it.

require('../common');
const { gcUntil } = require('../common/gc');
const assert = require('assert');
const { once } = require('events');
const { PassThrough, Readable, Stream, Writable } = require('stream');
const { test } = require('node:test');

const events = ['close', 'drain', 'error', 'finish', 'unpipe'];
const count = (stream) => events.map((event) => stream.listenerCount(event));
const newSource = (options) => new Readable({ read() {}, ...options });
const tick = () => new Promise(setImmediate);

const cases = {
  'destroyed': (dest) => {
    const src = newSource();
    src.pipe(dest);
    src.destroy();
    return src;
  },
  'destroyed with an error': (dest) => {
    const src = newSource();
    src.on('error', () => {});
    src.pipe(dest);
    src.destroy(new Error('failed'));
    return src;
  },
  'destroyed without a close event': (dest) => {
    const src = newSource({ emitClose: false });
    src.pipe(dest);
    src.destroy();
    return src;
  },
  'destroyed before it was piped': async (dest) => {
    const src = newSource();
    src.destroy();
    await once(src, 'close');
    src.pipe(dest);
    return src;
  },
  'destroyed while waiting for drain': async (dest) => {
    const src = newSource();
    src.pipe(dest);
    src.push('abc');
    await tick();
    src.destroy();
    return src;
  },
  'destroyed again after it was used again': async (dest) => {
    const src = newSource();
    src.pipe(dest);
    src.destroy();
    await once(src, 'close');
    src._undestroy();
    src.destroy();
    return src;
  },
  'a duplex stream': (dest) => {
    const src = new PassThrough();
    src.pipe(dest);
    src.destroy();
    return src;
  },
};

// This has to be the first test, because the first pipe of a destroyed source
// creates the registry for the cleanup.
test('collects the first destination', async () => {
  const ref = new WeakRef((() => {
    const dest = new PassThrough();
    cases.destroyed(dest);
    return dest;
  })());
  await gcUntil('first destination', () => ref.deref() === undefined);
});

for (const [name, create] of Object.entries(cases)) {
  test(`collects a source that is ${name}`, async () => {
    const dest = new PassThrough({ highWaterMark: 1 }).setMaxListeners(0);
    const before = count(dest);
    const refs = [];
    for (let i = 0; i < 10; i++)
      refs.push(new WeakRef(await create(dest)));
    // The last source can still be referenced from the stack.
    await gcUntil(name, () => refs.filter((ref) => ref.deref()).length <= 1);
    // The listeners are removed too.
    await gcUntil(name, () => count(dest).every((n, i) => n <= before[i] + 1));
    assert.strictEqual(dest.destroyed, false);
    assert.strictEqual(dest.writable, true);
  });
}

test('collects a source and a destination that references it', async () => {
  const refs = [];
  for (let i = 0; i < 10; i++) {
    const dest = new PassThrough();
    dest.source = cases.destroyed(dest);
    refs.push(new WeakRef(dest));
    await tick();
  }
  await gcUntil('cycle', () => refs.filter((ref) => ref.deref()).length <= 1);
});

test('does not hide errors of the destination', async () => {
  const dest = new Stream();
  dest.write = () => true;
  const ref = new WeakRef(cases.destroyed(dest));
  await gcUntil('source', () => ref.deref() === undefined);
  assert.throws(() => dest.emit('error', new Error('failed')), /failed/);
});

test('keeps the pipe of a source that is still referenced', async () => {
  for (const reset of [true, false]) {
    const src = newSource();
    const dest = new PassThrough();
    const closed = new PassThrough();
    src.pipe(dest);
    src.pipe(closed);
    src.destroy();
    await once(src, 'close');
    if (reset) src.removeAllListeners();
    for (let i = 0; i < 5; i++) {
      await tick();
      globalThis.gc();
    }
    closed.destroy();
    await once(closed, 'close');
    assert.deepStrictEqual(src._readableState.pipes, [dest]);
    src._undestroy();
    src.push('a');
    await tick();
    assert.strictEqual(dest.read()?.toString(), reset ? undefined : 'a');
  }
});

for (const [name, end] of Object.entries({
  'has ended': () => {},
  'ends after it was destroyed': (src) => {
    src.push('a');
    src.push(null);
    src.destroy();
  },
})) test(`keeps a source that ${name} until the destination finishes`, async () => {
  let finish;
  const dest = new Writable({
    write(chunk, encoding, callback) { callback(); },
    final(callback) { finish = callback; },
  });
  const unpiped = once(dest, 'unpipe');
  await (async () => {
    const src = name === 'has ended' ? Readable.from(['a']) : newSource();
    src.pipe(dest);
    await tick();
    end(src);
    if (!src.closed)
      await once(src, 'close');
  })();
  for (let i = 0; i < 5; i++) {
    await tick();
    globalThis.gc();
  }
  assert.strictEqual(dest.listenerCount('unpipe'), 2);
  finish();
  await unpiped;
});

// The second one is for classes that have their own `_undestroy()`.
for (const undestroy of [
  (src) => src._undestroy(),
  (src) => {
    src.destroyed = false;
    src._readableState.closed = false;
    src._readableState.closeEmitted = false;
  },
]) test('keeps a source that is used again', async () => {
  const dest = new PassThrough({ highWaterMark: 1 });
  await (async () => {
    const src = newSource();
    src.pipe(dest);
    src.destroy();
    await once(src, 'close');
    undestroy(src);
    src.push('abc');
    await tick();
    assert.strictEqual(dest.writableNeedDrain, true);
    src.push('d');
    src.push(null);
  })();
  // Only the destination leads to the source now.
  for (let i = 0; i < 5; i++) {
    await tick();
    globalThis.gc();
  }
  let data = '';
  dest.on('data', (chunk) => { data += chunk; });
  for (let i = 0; i < 10 && !dest.readableEnded; i++)
    await tick();
  assert.strictEqual(data, 'abcd');
  assert.strictEqual(dest.readableEnded, true);
});

test('does not keep old destinations of a source that is in use', async () => {
  const src = newSource();
  const last = new PassThrough();
  src.pipe(last);
  const refs = [];
  for (let i = 0; i < 10; i++) {
    const dest = new PassThrough();
    src.pipe(dest);
    if (i % 2 === 0)
      src.unpipe(dest);
    else
      dest.destroy();
    refs.push(new WeakRef(dest));
    await tick();
  }
  await gcUntil('old', () => refs.filter((ref) => ref.deref()).length <= 1);
  assert.deepStrictEqual(src._readableState.pipes, [last]);
});

test('does not keep a destination whose listeners were removed', async () => {
  for (const next of [[], [new PassThrough()]]) {
    const src = newSource();
    const ref = new WeakRef((() => {
      const dest = new PassThrough();
      src.pipe(dest);
      dest.removeAllListeners();
      src.removeAllListeners();
      for (const stream of next)
        src.pipe(stream);
      src.unpipe(dest);
      return dest;
    })());
    await gcUntil('destination', () => ref.deref() === undefined);
    assert.deepStrictEqual(src._readableState.pipes, next);
  }
});

// The garbage collection can run at any time, also in the same turn as an event
// of the destination.
test('collects a source while the destination is in use', async () => {
  const dest = new PassThrough({ highWaterMark: 1 });
  const before = dest.listenerCount('unpipe');
  await cases['destroyed while waiting for drain'](dest);
  await tick();
  for (let i = 0; i < 10 && dest.listenerCount('unpipe') > before; i++) {
    const src = newSource();
    src.pipe(dest, { end: false });
    src.unpipe(dest);
    dest.emit('drain');
    globalThis.gc();
    await tick();
    await tick();
  }
  assert.strictEqual(dest.listenerCount('unpipe'), before);
});

test('removes the listeners of many sources', async () => {
  const dest = new PassThrough().setMaxListeners(0);
  const before = count(dest);
  for (let i = 0; i < 1000; i++)
    cases.destroyed(dest);
  // The last source can still be referenced from the stack.
  await gcUntil('listeners', () => count(dest).every((n, i) => n <= before[i] + 1));
});
