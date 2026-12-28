'use strict';

const common = require('../common');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { writeFileSync } = require('node:fs');
const { open } = require('node:fs/promises');
const { setImmediate } = require('node:timers/promises');
const tmpdir = require('../common/tmpdir');

tmpdir.refresh();
const path = tmpdir.resolve('stream.txt');
writeFileSync(path, 'abc');

async function reuseHandle() {
  const handle = await open(path, 'r+');
  for (let i = 0; i < 3; i++) {
    const reader = handle.createReadStream({ autoClose: false, start: 0 });
    const ended = once(reader, 'end');
    reader.resume();
    await ended;
    await setImmediate();
    assert.strictEqual(handle.listenerCount('close'), 0);

    const writer = handle.createWriteStream({ autoClose: false, start: 0 });
    const finished = once(writer, 'finish');
    writer.end('abc');
    await finished;
    await setImmediate();
    assert.strictEqual(handle.listenerCount('close'), 0);
  }
  assert.strictEqual(await handle.readFile('utf8'), 'abc');
  await handle.close();
}

async function closeAutomatically() {
  const handle = await open(path, 'r+');
  const writer = handle.createWriteStream();
  const closed = once(writer, 'close');
  writer.end('abc');
  await closed;
  assert.strictEqual(handle.fd, -1);
  assert.strictEqual(handle.listenerCount('close'), 0);
}

async function flushWhenHandleCloses(autoClose) {
  const handle = await open(path, 'r+');
  const writer = handle.createWriteStream({ autoClose, flush: true });
  const closed = once(writer, 'close');
  writer.end('abc');
  await Promise.all([closed, handle.close()]);
  assert.strictEqual(handle.fd, -1);
}

reuseHandle()
  .then(closeAutomatically)
  .then(() => flushWhenHandleCloses(true))
  .then(() => flushWhenHandleCloses(false))
  .then(common.mustCall());
