'use strict';

const common = require('../common');
if (!common.hasCrypto) common.skip('missing crypto');

const assert = require('assert');
const fixtures = require('../common/fixtures');
const tls = require('tls');

// An empty write can be finished by the write that the socket below is busy
// with. The write after it must not be reported as finished too early then.

const options = {
  key: fixtures.readKey('agent1-key.pem'),
  cert: fixtures.readKey('agent1-cert.pem'),
};

const server = tls.createServer(options, common.mustCall((outer) => {
  new tls.TLSSocket(outer, { ...options, isServer: true }).resume();
}));

server.listen(0, common.mustCall(() => {
  const options = { port: server.address().port, rejectUnauthorized: false };
  const outer = tls.connect(options, common.mustCall(() => {
    const inner = tls.connect({ ...options, socket: outer });
    inner.on('secureConnect', common.mustCall(() => setImmediate(() => {
      outer.write('');
      inner.write('', common.mustSucceed(() => {
        inner.write('', common.mustSucceed(() => {
          inner.write('a', common.mustSucceed(() => {
            // Nothing is left to be written.
            assert.strictEqual(outer._handle.writeQueueSize, 0);
            inner.end();
          }));
        }));
      }));
    })));
    inner.on('close', common.mustCall(() => server.close()));
  }));
}));
