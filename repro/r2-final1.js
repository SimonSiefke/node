const { Database } = require('node:sqlite');
const columns = [{ name: 'a', type: 'INTEGER' }];
for (let i = 0; i < 10000; i++) {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE t (a INTEGER PRIMARY KEY)');
  const insert = db.prepare('INSERT INTO t VALUES (1)');
  for (let j = 0; j < 22; j++) {
    db.createModule(`m${j}`, { columns, rows: () => [] });
    db.exec(`SELECT a FROM m${j}`);
  }
  for (let j = 0; j < 22; j++) db.createModule(`m${j}`, { columns, rows: () => [] });
  for (let j = 0; j < 8; j++) db.createSession(); // not referenced
  globalThis.junk = new Array(i % 509).fill(i); // moves the start of the next garbage collection
  insert.run(); // SQLite frees the 22 old modules inside its pre-update hook
  db.close();
}
console.log('done');
