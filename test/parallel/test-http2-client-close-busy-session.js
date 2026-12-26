'use strict';

// Requests that are closed while the session is busy.

const common = require('../common');
if (!common.hasCrypto)
  common.skip('missing crypto');

const fixtures = require('../common/fixtures');
const http2 = require('http2');

const { NGHTTP2_CANCEL } = http2.constants;

// Requests that are closed while the session is writing are still sent.
{
  const count = 4;
  const server = http2.createSecureServer({
    key: fixtures.readKey('agent1-key.pem'),
    cert: fixtures.readKey('agent1-cert.pem'),
  });
  let received = 0;
  let client;
  server.on('stream', common.mustCall((stream) => {
    stream.on('error', () => {});
    if (++received === count) {
      client.destroy();
      server.close();
    }
  }, count));
  server.listen(0, common.mustCall(() => {
    client = http2.connect(`https://localhost:${server.address().port}`, {
      rejectUnauthorized: false,
    });
    for (let i = 0; i < count; i++) {
      const request = client.request({ ':method': 'POST' });
      request.on('close', common.mustCall());
      request.write('data');
      request.close();
    }
  }));
}

// The session can be closed after a waiting request was closed, also if the
// socket is busy when the last stream ends.
{
  const server = http2.createServer({ settings: { maxConcurrentStreams: 1 } });
  server.on('stream', common.mustCall((stream) => {
    stream.on('error', () => {});
    stream.once('data', () => stream.close());
  }));
  server.listen(0, common.mustCall(() => {
    const client = http2.connect(`http://localhost:${server.address().port}`);
    client.once('remoteSettings', common.mustCall(() => {
      const upload = client.request({ ':method': 'POST' });
      upload.on('error', () => {});
      upload.resume();
      setImmediate(common.mustCall(() => {
        const waiting = client.request();
        waiting.on('close', common.mustCall());
        waiting.close(NGHTTP2_CANCEL);
        setTimeout(common.mustCall(() => {
          client.close(common.mustCall(() => server.close()));
          upload.write(Buffer.alloc(16 * 1024 * 1024));
        }), 10);
      }));
    }));
  }));
}
