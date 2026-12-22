// Flags: --expose-gc
'use strict';

require('../common');
const { gcUntil } = require('../common/gc');
const assert = require('node:assert');
const { mock, test } = require('node:test');

const cases = {
  method: (object) => mock.method(object, 'method').mock.restore(),
  times: (object) => {
    mock.method(object, 'method', () => {}, { times: 1 });
    object.method();
  },
  property: (object) => mock.property(object, 'value', 2).mock.restore(),
};

for (const [name, run] of Object.entries(cases)) {
  test(`does not keep the object after restoring a mock (${name})`, async () => {
    const refs = [];
    for (let i = 0; i < 10; i++) {
      const object = { method() {}, value: 1 };
      run(object);
      refs.push(new WeakRef(object));
    }
    await gcUntil(name, () => refs.filter((ref) => ref.deref()).length <= 1);
  });
}

test('reset() does not touch a mock that was already restored', () => {
  const object = { method: () => 1 };
  mock.method(object, 'method', () => 2).mock.restore();
  object.method = () => 3;
  mock.reset();
  assert.strictEqual(object.method(), 3);
});

test('restoreAll() keeps the mocks associated with the tracker', () => {
  const fn = mock.fn(() => 1, () => 2);
  assert.strictEqual(fn(), 2);
  mock.restoreAll();
  assert.strictEqual(fn(), 1);
  fn.mock.mockImplementation(() => 3);
  assert.strictEqual(fn(), 3);
  mock.restoreAll();
  assert.strictEqual(fn(), 1);
  mock.reset();
});
