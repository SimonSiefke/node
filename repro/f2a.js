const { Database } = require('node:sqlite');
const db = new Database(':memory:');
db.createModule('m', {
  columns: [{ name: 'a', type: 'INTEGER' }],
  *rows() { try { yield [1]; yield [2]; } finally { globalThis.gc(); } },
});
(() => { db.prepare('SELECT a, a FROM m').iterate().next(); })();   // Only the first row.
db.close();
console.log('closed');
