// Flags: --expose-gc
'use strict';
const { Database } = require('node:sqlite');
const columns = [{ name: 'a', type: 'INTEGER' }];
const db = new Database(':memory:');
db.exec('CREATE TABLE t (a); INSERT INTO t VALUES (1), (2)');
db.createModule('m', { columns, *rows() { yield [1]; } });
let old = db.prepare('SELECT a FROM m');
console.log('old statement', old.get().a);
db.createModule('m', { columns, *rows() { yield [2]; } });
db.function('collect', (value) => {
  // The old statement is collected while another query is running.
  old = null;
  globalThis.gc();
  return value;
});
console.log('sum', db.prepare('SELECT sum(collect(a)) AS s FROM t').get().s);
