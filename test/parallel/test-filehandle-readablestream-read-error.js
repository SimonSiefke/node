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
  const result = await Promise.race([
    file.close(),
    setTimeout(common.platformTimeout(10_000), 'timeout', { ref: false }),
  ]);
  assert.strictEqual(result, undefined);
  assert.strictEqual(file.fd, -1);
})().then(common.mustCall());

(async () => {
  const file = await openAndFail({ autoClose: true });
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
