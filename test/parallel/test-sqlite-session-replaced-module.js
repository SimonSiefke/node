'use strict';

// SQLite can release a replaced module while it goes through the sessions of a
// database. Deleting the module at that point can cause a garbage collection,
// which would delete the sessions that are still in use.

const { skipIfSQLiteMissing } = require('../common');
skipIfSQLiteMissing();
const { Database } = require('node:sqlite');

const columns = [{ name: 'a', type: 'INTEGER' }];
const rows = () => [];
const moduleCount = 46;

let junk = [];
for (let i = 0; i < 1000; i++) {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE t (a INTEGER PRIMARY KEY)');
  const insert = db.prepare('INSERT INTO t VALUES (1)');
  for (let j = 0; j < moduleCount; j++) {
    db.createModule(`m${j}`, { columns, rows });
    db.exec(`SELECT a FROM m${j}`);
  }
  for (let j = 0; j < moduleCount; j++) {
    db.createModule(`m${j}`, { columns, rows });
  }
  for (let j = 0; j < 20; j++) db.createSession();
  // Allocate a different amount each time, so that a garbage collection starts
  // at a different point.
  junk = new Array(junk.length % 101 + 1).fill(i);
  // This is the first statement after the modules were replaced.
  insert.run();
  db.close();
}
