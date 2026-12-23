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

test('keeps a source that has ended until the destination finishes', async () => {
  let finish;
  const dest = new Writable({
    write(chunk, encoding, callback) { callback(); },
    final(callback) { finish = callback; },
  });
  const unpiped = once(dest, 'unpipe');
  await (async () => {
    const src = Readable.from(['a']);
    src.pipe(dest);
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

test('keeps a source that is used again', async () => {
  const dest = new PassThrough({ highWaterMark: 1 });
  await (async () => {
    const src = newSource();
    src.pipe(dest);
    src.destroy();
    await once(src, 'close');
    src._undestroy();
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
