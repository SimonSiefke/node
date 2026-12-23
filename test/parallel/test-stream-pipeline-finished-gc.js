// Flags: --expose-gc
'use strict';

// A finished pipeline should not keep its other streams alive through the
// listeners that it leaves on the last one.

const common = require('../common');
const { onGC, gcUntil } = require('../common/gc');
const { Writable, pipeline } = require('stream');

const destination = new Writable({
  write(chunk, encoding, callback) {
    callback();
  },
});
let released = false;

function start(callback) {
  const source = ['a'];
  onGC(source, { ongc() { released = true; } });
  pipeline(source, destination, callback);
}

start(common.mustSucceed(() => {
  gcUntil('the source is released', () => released).then(common.mustCall(() => {
    // Keeps the destination alive until here.
    destination.destroy();
  }));
}));
