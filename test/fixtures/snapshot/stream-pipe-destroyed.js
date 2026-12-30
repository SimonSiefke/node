'use strict';

const { PassThrough } = require('stream');

const dest = globalThis.dest = new PassThrough();
const src = new PassThrough();
src.pipe(dest);
src.destroy();
