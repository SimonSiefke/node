import '../common/index.mjs';
import tmpdir from '../common/tmpdir.js';

import assert from 'node:assert';
import { once } from 'node:events';
import { open, writeFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';

tmpdir.refresh();

const filePath = tmpdir.resolve('file.txt');

await writeFile(filePath, '1\n\n2\n');

let file;
try {
  file = await open(filePath);

  let i = 0;
  for await (const line of file.readLines()) {
    switch (i++) {
      case 0:
        assert.strictEqual(line, '1');
        break;

      case 1:
        assert.strictEqual(line, '');
        break;

      case 2:
        assert.strictEqual(line, '2');
        break;

      default:
        assert.fail();
        break;
    }
  }
} finally {
  await file?.close();
}

// The file is closed when the loop is terminated early, also if it was not
// read completely.
for (const lines of [3, 5000]) {
  await writeFile(filePath, 'line\n'.repeat(lines));

  const file = await open(filePath);
  const closed = once(file, 'close');
  for await (const line of file.readLines()) {
    assert.strictEqual(line, 'line');
    break;
  }
  await closed;
  assert.strictEqual(file.fd, -1);
}

// The file is also closed if a listener of the interface throws.
{
  const file = await open(filePath);
  const closed = once(file, 'close');
  const rl = file.readLines();
  const error = new Error('close');
  rl.on('close', () => { throw error; });
  await assert.rejects(async () => {
    // eslint-disable-next-line no-unused-vars
    for await (const line of rl) break;
  }, error);
  await closed;
}

// The file stays open if `autoClose` is false.
{
  const file = await open(filePath);
  // eslint-disable-next-line no-unused-vars
  for await (const line of file.readLines({ autoClose: false })) break;
  await setImmediate();
  assert.strictEqual((await file.read(Buffer.alloc(4), 0, 4, 0)).buffer.toString(), 'line');
  await file.close();
}

// The file can still be used after the interface was closed explicitly.
{
  const file = await open(filePath);
  file.readLines().close();
  await setImmediate();
  assert.strictEqual((await file.read(Buffer.alloc(4), 0, 4, 0)).buffer.toString(), 'line');
  await file.close();
}
