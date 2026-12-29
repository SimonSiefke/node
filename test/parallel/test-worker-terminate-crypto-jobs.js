'use strict';

const common = require('../common');
if (!common.hasCrypto) common.skip('missing crypto');

const { once } = require('events');
const { setTimeout: sleep } = require('timers/promises');
const { Worker } = require('worker_threads');

// Terminating a worker while results of crypto operations are being created
// must not abort the process.

const code = `
  const { generateKeyPair, subtle } = require('crypto');
  const algorithm = { name: 'ECDSA', namedCurve: 'P-256' };
  const webCrypto = () =>
    subtle.generateKey(algorithm, true, ['sign', 'verify']).then(webCrypto);
  const callback = () => generateKeyPair('ec', {
    namedCurve: 'P-256',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  }, callback);
  for (let i = 0; i < 8; i++) {
    webCrypto();
    callback();
  }
`;

async function test() {
  for (let i = 0; i < 25; i++) {
    const worker = new Worker(code, { eval: true });
    await once(worker, 'online');
    await sleep(i * 2);
    await worker.terminate();
  }
}

Promise.all([test(), test(), test()]).then(common.mustCall());
