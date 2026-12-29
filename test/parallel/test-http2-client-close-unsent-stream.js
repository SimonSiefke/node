'use strict';

// A stream that is closed while the maximum number of concurrent streams is
// reached must not wait until another stream has ended.

const common = require('../common');
if (!common.hasCrypto)
  common.skip('missing crypto');

const assert = require('assert');
const { once } = require('events');
const http2 = require('http2');

const { NGHTTP2_CANCEL, NGHTTP2_NO_ERROR, NGHTTP2_INTERNAL_ERROR } = http2.constants;

(async () => {
  const paths = [];
  const server = http2.createServer({ settings: { maxConcurrentStreams: 1 } });
  server.on('stream', common.mustCall((stream, headers) => {
    paths.push(headers[':path']);
    // The first stream stays open until all others are closed.
    if (headers[':path'] !== '/first') {
      stream.respond();
      stream.end();
    } else {
      server.first = stream;
    }
  }, 2));
  server.listen(0);
  await once(server, 'listening');

  const client = http2.connect(`http://localhost:${server.address().port}`);
  await once(client, 'remoteSettings');
  const first = client.request({ ':path': '/first' });
  first.resume();
  await once(server, 'stream');

  for (const code of [NGHTTP2_CANCEL, NGHTTP2_NO_ERROR]) {
    const stream = client.request({ ':path': '/closed' });
    stream.on('error', common.mustNotCall());
    stream.close(code);
    await once(stream, 'close');
    assert.strictEqual(stream.rstCode, code);
    assert.strictEqual(stream.destroyed, true);
  }

  {
    const stream = client.request({ ':path': '/closed' });
    stream.close(NGHTTP2_INTERNAL_ERROR);
    await assert.rejects(once(stream, 'close'), { code: 'ERR_HTTP2_STREAM_ERROR' });
  }

  // The session can still be used, and does not send the closed requests.
  const last = client.request({ ':path': '/last' });
  last.resume();
  server.first.respond();
  server.first.end();
  await once(last, 'close');
  assert.deepStrictEqual(paths, ['/first', '/last']);

  client.close();
  server.close();
})().then(common.mustCall());
