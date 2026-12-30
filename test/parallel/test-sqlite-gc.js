// Flags: --expose-gc
'use strict';

// A database that is no longer used must be garbage collected, even when
// objects that belong to it lead back to it.

const { skipIfSQLiteMissing } = require('../common');
skipIfSQLiteMissing();
const { gcUntil } = require('../common/gc');
const assert = require('node:assert');
const { test } = require('node:test');
const { Database } = require('node:sqlite');

const cases = {
  'function': (db) => db.function('f', () => db),
  'replaced function': (db) => {
    db.function('f', () => db);
    db.function('f', () => db);
  },
  'aggregate': (db) => db.aggregate('a', {
    start: () => db,
    step: () => db,
    inverse: () => db,
    result: () => db,
  }),
  'module': (db) => db.createModule('m', {
    columns: [{ name: 'a', type: 'INTEGER' }],
    *rows() { yield [db ? 1 : 0]; },
  }),
  'statement': (db) => { db.statement = db.prepare('SELECT 1'); },
  'function using a statement': (db) => {
    const statement = db.prepare('SELECT 1');
    db.function('f', () => statement.get());
  },
  'iterator': (db) => {
    db.iterator = db.prepare('SELECT 1 UNION SELECT 2').iterate();
    db.iterator.next();
  },
  'session': (db) => { db.session = db.createSession(); },
  'tag store': (db) => {
    db.store = db.createTagStore();
    db.row = db.store.get`SELECT 1`;
  },
};

for (const [name, setup] of Object.entries(cases)) {
  test(`collects a database with a ${name}`, async () => {
    const refs = [];
    for (let i = 0; i < 10; i++) {
      const db = new Database(':memory:');
      setup(db);
      refs.push(new WeakRef(db));
    }
    // The last database can still be referenced from the stack.
    await gcUntil(name, () => refs.filter((ref) => ref.deref()).length <= 1);
  });
}

test('keeps callbacks while the database is in use', () => {
  const db = new Database(':memory:');
  db.function('f', () => 1);
  db.function('f', () => 2);
  db.aggregate('a', { start: () => 10, step: (sum, value) => sum + value });
  db.createModule('m', {
    columns: [{ name: 'a', type: 'INTEGER' }],
    *rows() { yield [3]; },
  });
  const store = db.createTagStore(1);
  assert.strictEqual(store.get`SELECT 1 AS value`.value, 1);
  assert.strictEqual(store.get`SELECT 2 AS value`.value, 2);
  for (let i = 0; i < 5; i++) globalThis.gc();
  assert.strictEqual(db.prepare('SELECT f() AS value').get().value, 2);
  assert.strictEqual(db.prepare('SELECT a(5) AS value').get().value, 15);
  assert.strictEqual(db.prepare('SELECT a AS value FROM m').get().value, 3);
  assert.strictEqual(store.get`SELECT 2 AS value`.value, 2);
});

test('keeps the database while an object that belongs to it is in use', () => {
  const statement = new Database(':memory:').prepare('SELECT 1 AS value');
  const iterator = new Database(':memory:').prepare('SELECT 1 AS value').iterate();
  const session = (() => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE t (a INTEGER PRIMARY KEY)');
    const result = db.createSession();
    db.exec('INSERT INTO t VALUES (1)');
    return result;
  })();
  for (let i = 0; i < 5; i++) globalThis.gc();
  assert.strictEqual(statement.get().value, 1);
  assert.strictEqual(iterator.next().value.value, 1);
  assert.notStrictEqual(session.changeset().length, 0);
});

for (const query of [
  'SELECT a(a) FROM t GROUP BY a',
  'SELECT a(a) OVER (ORDER BY a ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) FROM t',
]) {
  test(`collects an unfinished aggregate query: ${query}`, async () => {
    const refs = [];
    for (let i = 0; i < 10; i++) {
      const db = new Database(':memory:');
      db.exec('CREATE TABLE t (a); INSERT INTO t VALUES (1), (1), (2), (2)');
      db.aggregate('a', {
        start: () => ({ db, sum: 0 }),
        step: (state, value) => ({ db, sum: state.sum + value }),
        inverse: (state, value) => ({ db, sum: state.sum - value }),
        result: (state) => state.sum,
      });
      const iterator = db.prepare(query).iterate();
      iterator.next();
      refs.push(new WeakRef(db));
    }
    await gcUntil('unfinished', () => refs.filter((ref) => ref.deref()).length <= 1);
  });
}

// SQLite releases a replaced module when it isn't used anymore. This can happen
// during a garbage collection, or while SQLite runs a statement.
function createModule(db, value) {
  function* rows() { yield [db ? value : 0]; }
  db.createModule('m', { columns: [{ name: 'a', type: 'INTEGER' }], rows });
  return new WeakRef(rows);
}

test('collects replaced modules that were used by a statement', async () => {
  const db = new Database(':memory:');
  const refs = [];
  for (let i = 0; i < 10; i++) {
    refs.push(createModule(db, i));
    assert.strictEqual(db.prepare('SELECT a FROM m').get().a, i);
  }
  createModule(db, 10);
  assert.strictEqual(db.prepare('SELECT a FROM m').get().a, 10);
  await gcUntil('replaced modules', () => refs.filter((ref) => ref.deref()).length <= 1);
  assert.strictEqual(db.prepare('SELECT a FROM m').get().a, 10);
});

test('collects replaced callbacks while the database is in use', async () => {
  const db = new Database(':memory:');
  const refs = [];
  for (let i = 0; i < 10; i++) {
    const fn = () => i;
    const step = (state, value) => i;
    const result = () => i;
    db.function('f', fn);
    db.aggregate('a', { start: 0, step, result });
    refs.push(new WeakRef(fn), new WeakRef(step), new WeakRef(result));
  }
  // The callbacks of the last registration are still in use.
  await gcUntil('replaced callbacks', () => refs.filter((ref) => ref.deref()).length <= 3);
  assert.strictEqual(db.prepare('SELECT f() AS value').get().value, 9);
  assert.strictEqual(db.prepare('SELECT a(1) AS value').get().value, 9);
});

test('collects databases with a replaced module that was used by a statement', async () => {
  const refs = [];
  for (let i = 0; i < 100; i++) {
    const db = new Database(':memory:');
    for (let j = 0; j < 3; j++) {
      createModule(db, j);
      assert.strictEqual(db.prepare('SELECT a FROM m').get().a, j);
    }
    refs.push(new WeakRef(db));
  }
  await gcUntil('databases', () => refs.filter((ref) => ref.deref()).length <= 1);
});

for (const method of ['close', 'deserialize']) {
  test(`${method}() can collect the statement of an open cursor`, () => {
    const db = new Database(':memory:');
    const buffer = db.serialize();
    let closed = 0;
    db.createModule('m', {
      columns: [{ name: 'a', type: 'INTEGER' }],
      *rows() {
        try {
          yield [1];
          yield [2];
        } finally {
          // Twice, in case the statement is only released after its iterator was
          // collected.
          globalThis.gc();
          globalThis.gc();
          closed++;
        }
      },
    });
    // The same name twice, so that the statement caches the column names.
    (() => { db.prepare('SELECT a, a FROM m').iterate().next(); })();
    db[method](buffer);
    assert.strictEqual(closed, 1);
  });
}
