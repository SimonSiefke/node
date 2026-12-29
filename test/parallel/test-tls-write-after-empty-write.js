'use strict';

const common = require('../common');
if (!common.hasCrypto) common.skip('missing crypto');

const fixtures = require('../common/fixtures');
const tls = require('tls');
const { Worker, isMainThread, parentPort } = require('worker_threads');

// The system can take only a part of a large write. The rest is written in the
// next iteration of the event loop, before the callback of an empty write that
// was started in the same tick. Neither of them must be forgotten.

if (isMainThread) {
  const worker = new Worker(__filename);
  worker.on('message', common.mustCall((port) => {
    const options = { port, rejectUnauthorized: false };
    const outer = tls.connect(options, common.mustCall(() => {
      const inner = tls.connect({ ...options, socket: outer });
      inner.on('secureConnect', common.mustCall(() => setImmediate(() => {
        outer.write('');
        inner.write(Buffer.alloc(4e6), common.mustSucceed(() => {
          inner.end('a');
        }));
        // Let the other thread read, so that the rest can be written.
        common.sleepSync(50);
      })));
      inner.on('close', common.mustCall(() => worker.terminate()));
      inner.resume();
    }));
  }));
} else {
  const options = {
    key: fixtures.readKey('agent1-key.pem'),
    cert: fixtures.readKey('agent1-cert.pem'),
  };
  const server = tls.createServer(options, (outer) => {
    new tls.TLSSocket(outer, { ...options, isServer: true }).resume();
  });
  server.listen(0, () => parentPort.postMessage(server.address().port));
}
