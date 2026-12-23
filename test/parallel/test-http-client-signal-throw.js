'use strict';

// A request whose constructor throws should not keep listening to its signal.

const common = require('../common');
const assert = require('assert');
const http = require('http');
const { queryObjects } = require('v8');

const { signal } = new AbortController();
const createConnection = () => { throw new Error('failed'); };

for (const options of [
  { method: 'a b' },
  { headers: { 'a b': '1' } },
  { maxHeaderSize: 'a' },
  { agent: Object.assign(new http.Agent(), { createConnection }) },
]) {
  assert.throws(() => http.request({ host: '127.0.0.1', ...options, signal }), Error);
}

setImmediate(common.mustCall(() => {
  assert.strictEqual(queryObjects(http.ClientRequest, { format: 'count' }), 0);
}));
