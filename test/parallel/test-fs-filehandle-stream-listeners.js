// Flags: --experimental-stream-iter
'use strict';

const common = require('../common');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { writeFileSync } = require('node:fs');
const { open } = require('node:fs/promises');
const tmpdir = require('../common/tmpdir');

tmpdir.refresh();
const path = tmpdir.resolve('stream.txt');
writeFileSync(path, 'abc');

async function reuseHandle() {
  const handle = await open(path, 'r+');

  const reader = handle.createReadStream({ autoClose: false, start: 0 });
  reader.resume();
  await once(reader, 'end');
  assert.strictEqual(handle.listenerCount('close'), 0);

  const writer = handle.createWriteStream({ autoClose: false, start: 0 });
  writer.end('abc');
  await once(writer, 'finish');
  assert.strictEqual(handle.listenerCount('close'), 0);

  assert.strictEqual(await handle.readFile('utf8'), 'abc');
  await handle.close();
}

async function closeAutomatically() {
  const handle = await open(path, 'r+');
  const writer = handle.createWriteStream();
  writer.end('abc');
  await once(writer, 'close');
  assert.strictEqual(handle.fd, -1);
  assert.strictEqual(handle.listenerCount('close'), 0);
}

// The reference must not be released a second time.
async function destroyFinishedStream() {
  const handle = await open(path, 'r+');
  const writer = handle.createWriteStream({ autoClose: false });
  writer.end('abc');
  await once(writer, 'finish');
  const closed = once(handle, 'close');
  writer.destroy();
  await closed;
  assert.strictEqual(handle.fd, -1);
}

async function flushFinishedStream() {
  const handle = await open(path, 'r+');
  const writer = handle.createWriteStream({ autoClose: false, flush: true });
  writer.end('abc');
  await once(writer, 'finish');
  handle.sync = common.mustCall(handle.sync);
  await handle.close();
}

async function closeFlushedStreamSync() {
  const handle = await open(path, 'r+');
  const writer = handle.createWriteStream({ autoClose: false, flush: true });
  writer.end('abc');
  await once(writer, 'finish');
  // This closes the handle synchronously, so the stream can't flush anymore.
  handle.writer({ autoClose: true }).endSync();
  assert.strictEqual(handle.fd, -1);
}

async function closeHandleOnEnd() {
  const handle = await open(path, 'r+');
  const reader = handle.createReadStream({ autoClose: false });
  reader.on('end', () => handle.close());
  reader.resume();
  await once(reader, 'close');
}

async function closeHandleDuringRead() {
  const handle = await open(path, 'r+');
  const reader = handle.createReadStream({ autoClose: false });
  const { read } = handle;
  handle.read = common.mustCall((...args) => {
    reader.push(null);
    return read.apply(handle, args);
  });
  reader.resume();
  await once(reader, 'end');
  await handle.close();
}

async function closeHandleInClose() {
  const handle = await open(path, 'r+');
  const writer = handle.createWriteStream();
  writer.close = () => handle.close();
  writer.write('abc');
  await writer.close();
  // The buffered data was written before the handle was closed.
  assert.strictEqual(writer.writableFinished, true);
}

async function abortFailedStream() {
  const handle = await open(path, 'r+');
  const controller = new AbortController();
  const options = { captureRejections: 'yes', signal: controller.signal };
  const error = { code: 'ERR_INVALID_ARG_TYPE' };
  assert.throws(() => handle.createReadStream(options), error);
  assert.throws(() => handle.createWriteStream(options), error);
  controller.abort();
  await handle.stat();
  await handle.close();
}

reuseHandle()
  .then(closeAutomatically)
  .then(destroyFinishedStream)
  .then(flushFinishedStream)
  .then(closeFlushedStreamSync)
  .then(closeHandleOnEnd)
  .then(closeHandleDuringRead)
  .then(closeHandleInClose)
  .then(abortFailedStream)
  .then(common.mustCall());
