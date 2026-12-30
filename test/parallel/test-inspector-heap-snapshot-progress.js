// Flags: --single-threaded-gc
'use strict';

// The progress of a heap snapshot is reported while V8 iterates over the heap.
// Listening to it from the same thread must not crash the process.
// The crash depended on the timing of the concurrent garbage collection.

const common = require('../common');
common.skipIfInspectorDisabled();

const assert = require('assert');
const { Session } = require('inspector/promises');

async function test(method) {
  const session = new Session();
  session.connect();

  const events = [];
  let progress;
  let snapshot = '';
  session.on('HeapProfiler.reportHeapSnapshotProgress', ({ params }) => {
    events.push('progress');
    progress = params;
  });
  session.on('HeapProfiler.addHeapSnapshotChunk', ({ params }) => {
    events.push('chunk');
    snapshot += params.chunk;
  });
  await session.post(`HeapProfiler.${method}`, { reportProgress: true });
  session.disconnect();

  // Exceptions in listeners are only reported as warnings, so check the result
  // here.
  assert.strictEqual(progress.finished, true);
  assert.strictEqual(progress.done, progress.total);
  // Everything is delivered in the right order.
  assert.strictEqual(events.lastIndexOf('progress') + 1,
                     events.indexOf('chunk'));
  assert.ok(JSON.parse(snapshot).snapshot.node_count > 0);
}

(async () => {
  await test('takeHeapSnapshot');
  await test('stopTrackingHeapObjects');
})().then(common.mustCall());
