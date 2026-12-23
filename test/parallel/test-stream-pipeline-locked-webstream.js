'use strict';

// pipeline() should fail and destroy the source if the web stream is locked.

const common = require('../common');
const assert = require('assert');
const { PassThrough, pipeline } = require('stream');

const { writable } = new TransformStream();
writable.getWriter();

const source = new PassThrough();
source.on('close', common.mustCall());

pipeline(source, writable, common.mustCall((err) => {
  assert.strictEqual(err.code, 'ERR_INVALID_STATE');
  assert.strictEqual(source.destroyed, true);
}));
