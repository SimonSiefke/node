'use strict';

// watch() should not leave a watcher open when the listener is invalid.

require('../common');
const assert = require('assert');
const fs = require('fs');

for (const recursive of [false, true]) {
  assert.throws(() => fs.watch(__dirname, { recursive }, 'invalid'), {
    code: 'ERR_INVALID_ARG_TYPE',
  });
}
assert(!process.getActiveResourcesInfo().includes('FSEventWrap'));
