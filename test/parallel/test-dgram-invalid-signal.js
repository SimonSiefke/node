'use strict';

// createSocket() should not leave an open handle behind when the signal is
// invalid.

require('../common');
const assert = require('assert');
const dgram = require('dgram');

assert.throws(() => dgram.createSocket({ type: 'udp4', signal: {} }), {
  code: 'ERR_INVALID_ARG_TYPE',
});
assert(!process.getActiveResourcesInfo().includes('UDPWrap'));
