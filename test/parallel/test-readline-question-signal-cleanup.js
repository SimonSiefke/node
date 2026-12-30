// Flags: --expose-internals
'use strict';

const common = require('../common');
const assert = require('assert');
const readline = require('readline');
const readlinePromises = require('readline/promises');
const { PassThrough } = require('stream');
const { promisify } = require('util');
const { getAbortAlgorithmCount } = require('internal/abort_controller');

// A question that can't be answered anymore must not stay registered on the
// signal.

function createInterface({ createInterface }, options) {
  const input = new PassThrough();
  const output = new PassThrough().setEncoding('utf8');
  return { input, output, rl: createInterface({ input, output, ...options }) };
}

// Closing the interface while the question is pending.
for (const terminal of [true, false]) {
  const { signal } = new AbortController();
  const { rl } = createInterface(readline, { terminal });
  rl.question('hello?', { signal }, common.mustNotCall());
  assert.strictEqual(getAbortAlgorithmCount(signal), 1);
  rl.close();
  process.nextTick(common.mustCall(() => {
    assert.strictEqual(getAbortAlgorithmCount(signal), 0);
    assert.strictEqual(rl.listenerCount('close'), 0);
  }));
}

// Another 'close' listener throws.
{
  const { signal } = new AbortController();
  const { rl } = createInterface(readline);
  rl.on('close', common.mustCall(() => { throw new Error('expected'); }));
  rl.question('hello?', { signal }, common.mustNotCall());
  assert.throws(() => rl.close(), { message: 'expected' });
  process.nextTick(common.mustCall(() => {
    assert.strictEqual(getAbortAlgorithmCount(signal), 0);
  }));
}

// Answering or aborting the question does not leave a listener on the interface.
{
  const ac = new AbortController();
  const { signal } = ac;
  const { rl } = createInterface(readline);
  const closeListeners = rl.listenerCount('close');

  rl.question('hello?', { signal }, common.mustCall());
  rl.write('hi\n');
  assert.strictEqual(getAbortAlgorithmCount(signal), 0);
  assert.strictEqual(rl.listenerCount('close'), closeListeners);

  rl.question('hello?', { signal }, common.mustNotCall());
  ac.abort();
  assert.strictEqual(getAbortAlgorithmCount(signal), 0);
  assert.strictEqual(rl.listenerCount('close'), closeListeners);
  rl.close();
}

// A question is ignored while another one is pending.
{
  const ac = new AbortController();
  const { signal } = ac;
  const { rl } = createInterface(readline);
  const closeListeners = rl.listenerCount('close');
  rl.question('hello?', common.mustCall());
  rl.question('ignored?', { signal }, common.mustNotCall());
  assert.strictEqual(getAbortAlgorithmCount(signal), 0);
  assert.strictEqual(rl.listenerCount('close'), closeListeners);
  // Aborting the ignored question does not cancel the pending one.
  ac.abort();
  rl.write('hi\n');
  rl.close();
}

// A question can't be asked after the interface is closed.
{
  const { signal } = new AbortController();
  const expected = { code: 'ERR_USE_AFTER_CLOSE' };
  const { rl } = createInterface(readline);
  rl.close();
  assert.throws(() => rl.question('hello?', { signal }, common.mustNotCall()), expected);
  assert.rejects(promisify(rl.question).call(rl, 'hello?', { signal }), expected)
    .then(common.mustCall());

  const { rl: rlPromises } = createInterface(readlinePromises);
  rlPromises.close();
  assert.rejects(rlPromises.question('hello?', { signal }), expected)
    .then(common.mustCall());

  assert.strictEqual(getAbortAlgorithmCount(signal), 0);
  assert.strictEqual(rl.listenerCount('close'), 0);
}

// An abort that also closes the interface still cancels the question.
{
  const ac = new AbortController();
  const { signal } = ac;
  const { rl, output } = createInterface(readline, { signal });
  rl.question('hello?', { signal }, common.mustNotCall());
  ac.abort();
  assert.strictEqual(output.read(), 'hello?\r\n');
}

// A line that arrives after such an abort is not an answer.
{
  const ac = new AbortController();
  const { signal } = ac;
  const { rl } = createInterface(readline, { signal });
  rl.question('first?', common.mustCall(() => {
    rl.question('second?', { signal }, common.mustNotCall());
    ac.abort();
  }));
  rl.on('line', common.mustCall((line) => assert.strictEqual(line, 'b')));
  rl.write('a\nb\n');
}

// Ctrl+C and Ctrl+D reject the promise.
for (const key of ['\x03', '\x04']) {
  const { signal } = new AbortController();
  const { input, rl } = createInterface(readlinePromises, { terminal: true });
  assert.rejects(rl.question('hello?', { signal }), { name: 'AbortError' })
    .then(common.mustCall(() => {
      assert.strictEqual(getAbortAlgorithmCount(signal), 0);
    }));
  assert.strictEqual(getAbortAlgorithmCount(signal), 1);
  input.write(key);
}

// A pending promise is still rejected when the signal is aborted after close.
{
  const ac = new AbortController();
  const { rl } = createInterface(readlinePromises);
  assert.rejects(rl.question('hello?', { signal: ac.signal }), {
    name: 'AbortError',
  }).then(common.mustCall());
  rl.close();
  setImmediate(() => ac.abort());
}
