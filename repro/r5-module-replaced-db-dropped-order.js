// Flags: --expose-gc
'use strict';
const { Database } = require('node:sqlite');
const columns = [{ name: 'a', type: 'INTEGER' }];
const filler = new Database(':memory:');
const keep = [];
(() => {
  const db = new Database(':memory:');
  db.createModule('m', { columns, *rows() { yield [1]; } });
  // Unrelated handles, so that the handle of the statement below is visited
  // before the handle of its database.
  for (let i = 0; i < 600; i++) keep.push(filler.prepare('SELECT 1'));
  const stmt = db.prepare('SELECT a FROM m');
  console.log('old statement', stmt.get());
  db.createModule('m', { columns, *rows() { yield [2]; } });
  console.log('new statement', db.prepare('SELECT a FROM m').get());
})();
// Neither the database nor its statements are reachable now.
for (let i = 0; i < 5; i++) globalThis.gc();
console.log('after gc', keep.length);
