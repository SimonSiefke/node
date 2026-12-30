'use strict';

// Concurrent lookups of the same host share one request. A callback that throws
// should not prevent the callbacks of the other lookups from being called.

const common = require('../common');
const assert = require('assert');
const dns = require('dns');

const error = new Error('callback failed');
process.on('uncaughtException', common.mustCall((err) => {
  assert.strictEqual(err, error);
}, 2));

dns.lookup('localhost', common.mustCall(() => { throw error; }));
dns.lookup('localhost', common.mustSucceed());
dns.lookup('localhost', common.mustCall(() => { throw error; }));
dns.lookup('localhost', { all: true }, common.mustSucceed((addresses) => {
  assert.ok(Array.isArray(addresses));
  assert.notStrictEqual(addresses.length, 0);
}));
