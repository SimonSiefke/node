// Flags: --expose-internals
'use strict';

const common = require('../common');
const assert = require('assert');
const { execFile, spawn } = require('child_process');
const { getAbortAlgorithmCount } = require('internal/abort_controller');

// A process that fails to spawn must not stay registered on the signal.
{
  const { signal } = new AbortController();
  const child = spawn('does-not-exist', { signal });
  assert.strictEqual(getAbortAlgorithmCount(signal), 1);
  child.on('exit', common.mustNotCall());
  child.on('error', common.mustCall((err) => {
    assert.strictEqual(err.code, 'ENOENT');
  }));
  child.on('close', common.mustCall(() => {
    assert.strictEqual(getAbortAlgorithmCount(signal), 0);
  }));
}

{
  const { signal } = new AbortController();
  const child = execFile('does-not-exist', { signal }, common.mustCall((err) => {
    assert.strictEqual(err.code, 'ENOENT');
  }));
  child.on('close', common.mustCall(() => {
    assert.strictEqual(getAbortAlgorithmCount(signal), 0);
  }));
}
