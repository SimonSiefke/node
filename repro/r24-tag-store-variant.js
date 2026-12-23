// Flags: --expose-gc
'use strict';
const { Database } = require('node:sqlite');
const columns = [{ name: 'a', type: 'INTEGER' }];
const db = new Database(':memory:');
const sql = db.createTagStore(1);
db.createModule('m', { columns, *rows() { yield [1]; } });
console.log('first module', sql.get`SELECT a FROM m`.a);
db.createModule('m', { columns, *rows() { yield [2]; } });
// The cached statement still uses the first module.
console.log('cached statement', sql.get`SELECT a FROM m`.a);
// Another query evicts it. No statement is held by this script.
console.log('other query', sql.get`SELECT 3 AS a`.a);
for (let i = 0; i < 5; i++) globalThis.gc();
console.log('after gc', sql.get`SELECT a FROM m`.a);
