const { Database } = require('node:sqlite');
const mod = (n) => ({ columns: [{ name: 'a', type: 'INTEGER' }], *rows() { yield [n]; } });
const db = new Database(':memory:');
db.createModule('m', mod(1));
db.prepare('SELECT a FROM m').get();   // This statement still uses module 1.
db.createModule('m', mod(2));
db.prepare('SELECT a FROM m').get();
setImmediate(() => { globalThis.gc(); console.log('after gc', db.prepare('SELECT a FROM m').get().a); });
