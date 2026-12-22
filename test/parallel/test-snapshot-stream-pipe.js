'use strict';

// A snapshot can be built after a piped source was destroyed.

require('../common');
const { buildSnapshot } = require('../common/snapshot');
const fixtures = require('../common/fixtures');
const tmpdir = require('../common/tmpdir');

tmpdir.refresh();
buildSnapshot(fixtures.path('snapshot', 'stream-pipe-destroyed.js'));
