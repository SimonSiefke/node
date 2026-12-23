const { Database } = require('node:sqlite');
const mod = (n) => ({ columns: [{ name: 'a', type: 'INTEGER' }], *rows() { yield [n]; } });
for (let i = 0; i < 200; i++) {
  const db = new Database(':memory:');
  db.createModule('m', mod(1));
  db.prepare('SELECT a FROM m').get();
  db.createModule('m', mod(2));
  db.prepare('SELECT a FROM m').get();
}
setImmediate(() => { globalThis.gc(); console.log('after gc'); });
