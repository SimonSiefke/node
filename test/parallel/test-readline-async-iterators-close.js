'use strict';

// Leaving a loop over an interface should close the interface and remove its
// listeners from the input.

const common = require('../common');
const assert = require('assert');
const { createInterface } = require('readline');
const { PassThrough } = require('stream');

const loops = {
  async break(rl) {
    // eslint-disable-next-line no-unused-vars
    for await (const line of rl) break;
  },
  async return(rl) {
    for await (const line of rl) return line;
  },
  async throw(rl) {
    try {
      for await (const line of rl) throw new Error(line);
    } catch (err) {
      if (err.message !== 'a') throw err;
    }
  },
};

(async () => {
  for (const loop of Object.values(loops)) {
    const input = new PassThrough();
    const rl = createInterface({ input });
    rl.on('close', common.mustCall());
    const left = loop(rl);
    input.write('a\nb\n');
    await left;
    assert.strictEqual(rl.closed, true);
    assert.strictEqual(input.isPaused(), true);
    assert.strictEqual(input.destroyed, false);
    assert.strictEqual(input.listenerCount('data'), 0);
    assert.strictEqual(input.listenerCount('end'), 0);
    assert.strictEqual(input.listenerCount('error'), 0);
  }

  // The iterator is also finished if a listener throws.
  {
    const input = new PassThrough();
    const rl = createInterface({ input });
    const error = new Error('close');
    rl.on('close', common.mustCall(() => { throw error; }));
    const left = loops.break(rl);
    input.write('a\n');
    await assert.rejects(left, error);
    assert.strictEqual(rl.listenerCount('line'), 0);
    assert.deepStrictEqual(await rl[Symbol.asyncIterator]().next(), { value: undefined, done: true });
  }
})().then(common.mustCall());
