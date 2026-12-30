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

async function closeHandleOnEnd() {
  const handle = await open(path, 'r+');
  const reader = handle.createReadStream({ autoClose: false });
  reader.on('end', () => handle.close());
  reader.resume();
  await once(reader, 'close');
}

reuseHandle()
  .then(closeAutomatically)
  .then(destroyFinishedStream)
  .then(flushFinishedStream)
  .then(closeHandleOnEnd)
  .then(common.mustCall());
