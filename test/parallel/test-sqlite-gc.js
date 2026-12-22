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

test('keeps the database while a statement or an iterator is in use', () => {
  const statement = new Database(':memory:').prepare('SELECT 1 AS value');
  const iterator = new Database(':memory:').prepare('SELECT 1 AS value').iterate();
  for (let i = 0; i < 5; i++) globalThis.gc();
  assert.strictEqual(statement.get().value, 1);
  assert.strictEqual(iterator.next().value.value, 1);
});

test('collects an unfinished aggregate query', async () => {
  const refs = [];
  for (let i = 0; i < 10; i++) {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE t (a); INSERT INTO t VALUES (1), (1), (2), (2)');
    db.aggregate('a', { start: 0, step: (sum, value) => sum + value, result: () => (db ? 1 : 0) });
    const iterator = db.prepare('SELECT a(a) FROM t GROUP BY a').iterate();
    iterator.next();
    refs.push(new WeakRef(db));
  }
  await gcUntil('unfinished', () => refs.filter((ref) => ref.deref()).length <= 1);
});
