'use strict';

// An error that a callback of finished() throws should be handled in the async
// context of finished().

const common = require('../common');
const assert = require('assert');
const { AsyncLocalStorage } = require('async_hooks');
const { finished } = require('stream');

const storage = new AsyncLocalStorage();
const stream = new ReadableStream({ start(c) { c.error(new Error('stream')); } });
process.on('uncaughtException', common.mustCall((err) => {
  assert.strictEqual(err.message, 'stream');
  assert.strictEqual(storage.getStore(), 1);
}));
storage.run(1, finished, stream, common.mustCall((err) => { throw err; }));
