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
    } catch {
      // Expected.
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
    assert.strictEqual(input.listenerCount('data'), 0);
    assert.strictEqual(input.listenerCount('end'), 0);
  }
})().then(common.mustCall());
