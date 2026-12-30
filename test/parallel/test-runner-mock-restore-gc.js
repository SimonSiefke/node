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
  // restoreAll() only keeps the mocks associated while it runs.
  mock.restoreAll();
  const object = { method: () => 1 };
  mock.method(object, 'method', () => 2).mock.restore();
  object.method = () => 3;
  mock.reset();
  assert.strictEqual(object.method(), 3);
});

test('restoreAll() keeps the mocks associated with the tracker', () => {
  const object = { method: () => 1, value: 1 };
  const original = object.method;
  const method = mock.method(object, 'method', () => 2);
  mock.property(object, 'value', 2);
  const fn = mock.fn(() => 1, () => 2);

  mock.restoreAll();
  assert.strictEqual(object.method, original);
  assert.strictEqual(object.value, 1);
  assert.strictEqual(fn(), 1);

  // The tracker restores all of them again.
  object.method = method;
  object.value = 3;
  fn.mock.mockImplementation(() => 3);
  mock.restoreAll();
  assert.strictEqual(object.method, original);
  assert.strictEqual(object.value, 1);
  assert.strictEqual(fn(), 1);
  mock.reset();
});

test('restore() keeps a mock function associated with the tracker', () => {
  const fn = mock.fn(() => 1, () => 2);
  fn.mock.restore();
  fn.mock.mockImplementation(() => 3);
  assert.strictEqual(fn(), 3);
  mock.restoreAll();
  assert.strictEqual(fn(), 1);
  mock.reset();
});

test('restoreAll() restores a mock that is created while it runs', () => {
  const other = { method: () => 1 };
  let createMock = false;
  const object = new Proxy({ method() {} }, {
    defineProperty(target, key, descriptor) {
      if (createMock) {
        createMock = false;
        mock.method(other, 'method', () => 2);
      }
      return Reflect.defineProperty(target, key, descriptor);
    },
  });
  mock.method(object, 'method');
  createMock = true;
  mock.restoreAll();
  assert.strictEqual(other.method(), 1);
  mock.reset();
});

test('restoreAll() keeps the mocks associated when it is called again while it runs', () => {
  const second = { method: () => 1 };
  const original = second.method;
  let restoreAgain = false;
  const first = new Proxy({ method() {} }, {
    defineProperty(target, key, descriptor) {
      if (restoreAgain) {
        restoreAgain = false;
        mock.restoreAll();
      }
      return Reflect.defineProperty(target, key, descriptor);
    },
  });
  mock.method(first, 'method');
  const method = mock.method(second, 'method', () => 2);
  restoreAgain = true;
  mock.restoreAll();

  second.method = method;
  mock.restoreAll();
  assert.strictEqual(second.method, original);
  mock.reset();
});
