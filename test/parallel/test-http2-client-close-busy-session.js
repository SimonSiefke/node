'use strict';

// Requests that are closed while the session is busy.

const common = require('../common');
if (!common.hasCrypto)
  common.skip('missing crypto');

const fixtures = require('../common/fixtures');
const h2test = require('../common/http2');
const http2 = require('http2');
const { duplexPair } = require('stream');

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

// The session can be closed after a waiting request was closed, also if the last
// stream ends after everything else has been sent.
{
  const [clientSide, peer] = duplexPair();
  const settings = http2.getPackedSettings({ maxConcurrentStreams: 1 });
  peer.write(new h2test.Frame(settings.length, 4, 0, 0).data);
  peer.write(settings);
  peer.on('end', common.mustCall(() => peer.end()));
  peer.resume();

  const client = http2.connect('http://localhost', {
    createConnection: () => clientSide,
  });
  client.once('remoteSettings', common.mustCall(() => {
    const first = client.request();
    first.on('error', () => {});
    const waiting = client.request();
    waiting.close(NGHTTP2_CANCEL);
    waiting.on('close', common.mustCall(() => {
      client.close(common.mustCall());
      // The GOAWAY frame of the client.
      peer.once('data', common.mustCall(() => {
        peer.write(new h2test.RstStreamFrame(first.id, NGHTTP2_CANCEL).data);
      }));
    }));
  }));
}

// The session notices that the server has closed the connection, also if a
// waiting request was closed and the last response is not read.
{
  const server = http2.createServer({ settings: { maxConcurrentStreams: 1 } });
  server.on('stream', common.mustCall((stream) => {
    stream.on('error', () => {});
    stream.once('data', () => {
      stream.respond({ ':status': 413 });
      stream.end('too large');
      stream.on('finish', () => stream.close());
    });
  }));
  server.listen(0, common.mustCall(() => {
    const client = http2.connect(`http://localhost:${server.address().port}`);
    client.on('close', common.mustCall(() => server.close()));
    client.once('remoteSettings', common.mustCall(() => {
      const upload = client.request({ ':method': 'POST' });
      upload.on('response', common.mustCall());
      setImmediate(common.mustCall(() => {
        const waiting = client.request();
        waiting.on('close', common.mustCall());
        waiting.close(NGHTTP2_CANCEL);
        client.close();
        upload.write(Buffer.alloc(16 * 1024 * 1024));
      }));
    }));
  }));
}
