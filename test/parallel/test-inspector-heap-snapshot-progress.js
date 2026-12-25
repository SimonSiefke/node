'use strict';

// The progress of a heap snapshot is reported while V8 iterates over the heap.
// Listening to it from the same thread must not crash the process.

const common = require('../common');
common.skipIfInspectorDisabled();

const assert = require('assert');
const { Session } = require('inspector');

for (const method of ['takeHeapSnapshot', 'stopTrackingHeapObjects']) {
  const session = new Session();
  session.connect();

  const events = [];
  let progress;
  let snapshot = '';
  session.on('HeapProfiler.reportHeapSnapshotProgress',
             common.mustCallAtLeast(({ params }) => {
               events.push('progress');
               progress = params;
             }));
  session.on('HeapProfiler.addHeapSnapshotChunk',
             common.mustCallAtLeast(({ params }) => {
               events.push('chunk');
               snapshot += params.chunk;
             }));
  session.post('HeapProfiler.startTrackingHeapObjects', common.mustSucceed());
  session.post(`HeapProfiler.${method}`, {
    reportProgress: true,
  }, common.mustSucceed(() => {
    assert.strictEqual(progress.finished, true);
    assert.strictEqual(progress.done, progress.total);
    // Everything is delivered in the right order.
    assert.strictEqual(events.lastIndexOf('progress') + 1,
                       events.indexOf('chunk'));
    assert.ok(JSON.parse(snapshot).snapshot.node_count > 0);
    setImmediate(() => session.disconnect());
  }));
}
