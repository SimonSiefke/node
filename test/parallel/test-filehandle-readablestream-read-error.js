'use strict';

// If reading fails, the stream must release the FileHandle. Otherwise the file
// can't be closed anymore.

const common = require('../common');
const assert = require('assert');
const { open } = require('fs/promises');
const { setTimeout } = require('timers/promises');

process.on('unhandledRejection', common.mustNotCall());

async function openAndFail(options) {
  const file = await open(__filename);
  const error = new Error('read failed');
  file.read = common.mustCall(async () => { throw error; });
  const readable = file.readableWebStream(options);
  const reader = readable.getReader();
  await assert.rejects(reader.read(), error);
  await assert.rejects(reader.closed, error);
  return file;
}

(async () => {
  const file = await openAndFail();
  assert.notStrictEqual(file.fd, -1);
  await file.close();
  assert.strictEqual(file.fd, -1);
})().then(common.mustCall());

(async () => {
  const file = await openAndFail({ autoClose: true });
  assert.strictEqual(file.fd, -1);
  await file.close();
})().then(common.mustCall());

// Failing to close the file after that is not an unhandled rejection.
(async () => {
  const file = await open(__filename);
  file.read = common.mustCall(async () => { throw new Error('read failed'); });
  const { close } = file;
  file.close = common.mustCall(async () => { throw new Error('close failed'); });
  const reader = file.readableWebStream({ autoClose: true }).getReader();
  await assert.rejects(reader.read(), { message: 'read failed' });
  await setTimeout(1);
  await close();
})().then(common.mustCall());

// The stream also fails if the file ends in the middle of an element.
(async () => {
  const file = await open(__filename);
  const sizes = [1, 0];
  file.read = common.mustCall(async () => ({ bytesRead: sizes.shift() }), 2);
  const reader = file.readableWebStream().getReader({ mode: 'byob' });
  await assert.rejects(reader.read(new Uint16Array(1)), {
    code: 'ERR_INVALID_STATE',
  });
  await file.close();
  assert.strictEqual(file.fd, -1);
})().then(common.mustCall());

// Canceling the stream while a read is pending must release the file once.
(async () => {
  const file = await open(__filename);
  const { promise, reject } = Promise.withResolvers();
  const started = Promise.withResolvers();
  file.read = common.mustCall(() => {
    started.resolve();
    return promise;
  });
  const reader = file.readableWebStream().getReader();
  const read = reader.read();
  await started.promise;
  await reader.cancel();
  reject(new Error('read failed'));
  await read;
  await setTimeout(1);
  assert.strictEqual((await file.stat()).isFile(), true);
  await file.close();
})().then(common.mustCall());
