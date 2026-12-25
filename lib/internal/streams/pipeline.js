// Ported from https://github.com/mafintosh/pump with
// permission from the author, Mathias Buus (@mafintosh).

'use strict';

const {
  ArrayIsArray,
  ArrayPrototypePop,
  ArrayPrototypePush,
  ObjectDefineProperty,
  Promise,
  SymbolAsyncIterator,
  SymbolDispose,
} = primordials;

const { eos } = require('internal/streams/end-of-stream');
const {
  getAbortReason,
  isAborted,
  once,
  promisify: { custom: customPromisify },
} = require('internal/util');
const destroyImpl = require('internal/streams/destroy');
const Duplex = require('internal/streams/duplex');
const { isGeneratorFunction } = require('internal/util/types');
const {
  AbortError,
  aggregateTwoErrors,
  codes: {
    ERR_INVALID_ARG_TYPE,
    ERR_INVALID_RETURN_VALUE,
    ERR_MISSING_ARGS,
    ERR_STREAM_DESTROYED,
    ERR_STREAM_PREMATURE_CLOSE,
    ERR_STREAM_UNABLE_TO_PIPE,
  },
} = require('internal/errors');

const {
  validateFunction,
  validateAbortSignal,
} = require('internal/validators');

const {
  isIterable,
  isReadable,
  isReadableNodeStream,
  isNodeStream,
  isTransformStream,
  isWebStream,
  isReadableStream,
  isReadableFinished,
} = require('internal/streams/utils');
const {
  AbortController,
  getControllerSignal,
  signalAbort,
} = require('internal/abort_controller');

let PassThrough;
let Readable;
let WebReadableStream;
let addAbortAlgorithmDisposable;

const noop = () => {};

function destroyer(stream, reading, writing) {
  let finished = false;
  stream.on('close', () => {
    finished = true;
  });

  const cleanup = eos(stream, { readable: reading, writable: writing }, (err) => {
    finished = !err;
  });

  return {
    destroy: (err) => {
      if (finished) return;
      finished = true;
      destroyImpl.destroyer(stream, err || new ERR_STREAM_DESTROYED('pipe'));
    },
    cleanup,
  };
}

function popCallback(streams) {
  // Streams should never be an empty array. It should always contain at least
  // a single stream. Therefore optimize for the average case instead of
  // checking for length === 0 as well.
  validateFunction(streams[streams.length - 1], 'streams[stream.length - 1]');
  return streams.pop();
}

function makeAsyncIterable(val) {
  if (isIterable(val)) {
    return val;
  } else if (isReadableNodeStream(val)) {
    // Legacy streams are not Iterable.
    return fromReadable(val);
  }
  throw new ERR_INVALID_ARG_TYPE(
    'val', ['Readable', 'Iterable', 'AsyncIterable'], val);
}

async function* fromReadable(val) {
  Readable ??= require('internal/streams/readable');
  yield* Readable.prototype[SymbolAsyncIterator].call(val);
}

async function pumpToNode(iterable, writable, finish, { end }) {
  let error;
  let onresolve = null;

  const resume = (err) => {
    if (err) {
      error = err;
    }

    if (onresolve) {
      const callback = onresolve;
      onresolve = null;
      callback();
    }
  };

  const wait = () => new Promise((resolve, reject) => {
    if (error) {
      reject(error);
    } else {
      onresolve = () => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      };
    }
  });

  writable.on('drain', resume);
  const cleanup = eos(writable, { readable: false }, resume);

  try {
    if (writable.writableNeedDrain) {
      await wait();
    }

    for await (const chunk of iterable) {
      if (!writable.write(chunk)) {
        await wait();
      }
    }

    if (end) {
      writable.end();
      await wait();
    }

    finish();
  } catch (err) {
    finish(error !== err ? aggregateTwoErrors(error, err) : err);
  } finally {
    cleanup();
    writable.off('drain', resume);
  }
}

// Ends a source that nobody reads from.
function releaseSource(source, err) {
  if (isNodeStream(source)) {
    source.on('error', noop);
    destroyImpl.destroyer(source, err);
  } else if (isReadableStream(source)) {
    // This rejects if somebody reads from the stream. The reader is not
    // released, a function that reads later should not see a normal end.
    (async () => source.getReader().cancel(err))().catch(noop);
  } else if (typeof source?.return === 'function') {
    // For example the iterator of events.on().
    (async () => source.return())().catch(noop);
  }
}

// Returns the stream that the next stage reads from.
function startPumpToWeb(readable, stream, finish, { end, reading, state }) {
  const writable = isTransformStream(stream) ? stream.writable : stream;
  let writer;
  try {
    // This throws if the stream is locked.
    writer = writable.getWriter();
  } catch (err) {
    // Wait until all stages are started, and it is known which streams have
    // already ended.
    process.nextTick(fail, state, state.sources.length, state.inputs, err);
    state.inputs = [];
    if (!reading) {
      return stream;
    }
    // The next stages get the error from their source.
    WebReadableStream ??= require('internal/webstreams/readablestream').ReadableStream;
    return new WebReadableStream({
      __proto__: null,
      type: 'bytes',
      start(controller) { controller.error(err); },
    });
  }
  ArrayPrototypePush(state.writers, writer);
  state.inputs = [];
  pumpToWeb(readable, writer, finish, { end });
  return stream;
}

async function pumpToWeb(readable, writer, finish, { end }) {
  // https://streams.spec.whatwg.org/#example-manual-write-with-backpressure
  try {
    for await (const chunk of readable) {
      await writer.ready;
      writer.write(chunk).catch(() => {});
    }

    await writer.ready;

    if (end) {
      await writer.close();
    }

    finish();
  } catch (err) {
    try {
      await writer.abort(err);
      finish(err);
    } catch (err) {
      finish(err);
    }
  }
}

// Called when a web stream can't be written to. The other stages may wait for
// that stream, so they can't finish on their own. `count` is the number of
// sources up to that stream, the stages after it get the error on their own.
// `inputs` are the iterators of functions that have not started.
function fail({ finishImpl, sources, writers }, count, inputs, err) {
  finishImpl(err, true);
  for (let i = 0; i < writers.length; i++) {
    writers[i].abort(err).catch(noop);
  }
  for (let i = 0; i < sources.length; i++) {
    if (i < count || isNodeStream(sources[i])) {
      releaseSource(sources[i], err);
    }
  }
  for (let i = 0; i < inputs.length; i++) {
    releaseSource(inputs[i], err);
  }
}

function pipeline(...streams) {
  return pipelineImpl(streams, once(popCallback(streams)));
}

function pipelineImpl(streams, callback, opts) {
  if (streams.length === 1 && ArrayIsArray(streams[0])) {
    streams = streams[0];
  }

  if (streams.length < 2) {
    throw new ERR_MISSING_ARGS('streams');
  }

  const ac = new AbortController();
  const signal = getControllerSignal(ac);
  const outerSignal = opts?.signal;

  // Need to cleanup event listeners if last stream is readable
  // https://github.com/nodejs/node/issues/35452
  const lastStreamCleanup = [];

  validateAbortSignal(outerSignal, 'options.signal');

  function abort() {
    finishImpl(new AbortError(undefined, { cause: getAbortReason(outerSignal) }));
  }

  addAbortAlgorithmDisposable ??=
      require('internal/events/abort_listener').addAbortAlgorithmDisposable;
  let disposable;
  if (outerSignal) {
    disposable = addAbortAlgorithmDisposable(outerSignal, abort);
  }

  let error;
  let value;
  const destroys = [];

  let finishCount = 0;

  function finish(err) {
    finishImpl(err, --finishCount === 0);
  }

  function finishOnlyHandleError(err) {
    finishImpl(err, false);
  }

  function finishImpl(err, final) {
    if (err && (!error || error.code === 'ERR_STREAM_PREMATURE_CLOSE' || error.name === 'AbortError')) {
      error = err;
    }

    if (!error && !final) {
      return;
    }

    while (destroys.length) {
      destroys.shift()(error);
    }

    disposable?.[SymbolDispose]();
    signalAbort(ac);

    if (final) {
      if (!error) {
        lastStreamCleanup.forEach((fn) => fn());
      }
      process.nextTick(callback, error, value);
    }
  }

  // Not used in a closure here, the listeners on the streams would keep it alive.
  const state = { __proto__: null, finishImpl, sources: [], inputs: [], writers: [] };

  let ret;
  for (let i = 0; i < streams.length; i++) {
    const stream = streams[i];
    const reading = i < streams.length - 1;
    const writing = i > 0;
    const next = i + 1 < streams.length ? streams[i + 1] : null;
    const end = reading || opts?.end !== false;
    const isLastStream = i === streams.length - 1;

    // Node.js streams are destroyed by `destroys`.
    if (reading && typeof stream !== 'function' && !isNodeStream(stream)) {
      ArrayPrototypePush(state.sources, isTransformStream(stream) ? stream.readable : stream);
    }

    if (isNodeStream(stream)) {
      if (next !== null && (next?.closed || next?.destroyed)) {
        throw new ERR_STREAM_UNABLE_TO_PIPE();
      }

      if (end) {
        const { destroy, cleanup } = destroyer(stream, reading, writing);
        destroys[destroys.length] = destroy;

        if (isReadable(stream) && isLastStream) {
          lastStreamCleanup[lastStreamCleanup.length] = cleanup;
        }
      }

      // Catch stream errors that occur after pipe/pump has completed.
      function onError(err) {
        if (
          err &&
          err.name !== 'AbortError' &&
          err.code !== 'ERR_STREAM_PREMATURE_CLOSE'
        ) {
          finishOnlyHandleError(err);
        }
      }
      stream.on('error', onError);
      if (isReadable(stream) && isLastStream) {
        lastStreamCleanup[lastStreamCleanup.length] = () => {
          stream.removeListener('error', onError);
        };
      }
    }

    if (i === 0) {
      if (typeof stream === 'function') {
        ret = stream({ signal });
        if (!isIterable(ret)) {
          throw new ERR_INVALID_RETURN_VALUE(
            'Iterable, AsyncIterable or Stream', 'source', ret);
        }
      } else if (isIterable(stream) || isReadableNodeStream(stream) || isTransformStream(stream)) {
        ret = stream;
      } else {
        ret = Duplex.from(stream);
      }
      if (ret !== stream) {
        ArrayPrototypePush(state.sources, ret);
      }
    } else if (typeof stream === 'function') {
      if (isTransformStream(ret)) {
        ret = makeAsyncIterable(ret?.readable);
      } else {
        ret = makeAsyncIterable(ret);
      }
      const input = ret;
      const { sources } = state;
      // Ending an iterator looks like a normal end to the function that reads
      // from it, so this is only done if the function has not started.
      const isIterator = sources[sources.length - 1] === input && !isNodeStream(input) && !isReadableStream(input);
      if (isIterator) {
        ArrayPrototypePush(state.inputs, ArrayPrototypePop(sources));
      }
      // Generator functions start when somebody reads from them. Other
      // functions may read immediately, and start the functions before them.
      if (!isGeneratorFunction(stream)) {
        state.inputs = [];
      }
      ret = stream(input, { signal });

      if (reading) {
        if (!isIterable(ret, true)) {
          throw new ERR_INVALID_RETURN_VALUE(
            'AsyncIterable', `transform[${i - 1}]`, ret);
        }
        if (ret !== input || isIterator) {
          ArrayPrototypePush(sources, ret);
        }
      } else {
        PassThrough ??= require('internal/streams/passthrough');

        // If the last argument to pipeline is not a stream
        // we must create a proxy stream so that pipeline(...)
        // always returns a stream which can be further
        // composed through `.pipe(stream)`.

        const pt = new PassThrough({
          objectMode: true,
        });

        // Handle Promises/A+ spec, `then` could be a getter that throws on
        // second use.
        const then = ret?.then;
        if (typeof then === 'function') {
          finishCount++;
          then.call(ret,
                    (val) => {
                      value = val;
                      if (val != null) {
                        pt.write(val);
                      }
                      if (end) {
                        pt.end();
                      }
                      process.nextTick(finish);
                    }, (err) => {
                      pt.destroy(err);
                      process.nextTick(finish, err);
                    },
          );
        } else if (isIterable(ret, true)) {
          finishCount++;
          pumpToNode(ret, pt, finish, { end });
        } else if (isReadableStream(ret) || isTransformStream(ret)) {
          const toRead = ret.readable || ret;
          finishCount++;
          pumpToNode(toRead, pt, finish, { end });
        } else {
          throw new ERR_INVALID_RETURN_VALUE(
            'AsyncIterable or Promise', 'destination', ret);
        }

        ret = pt;

        const { destroy, cleanup } = destroyer(ret, false, true);
        destroys[destroys.length] = destroy;
        if (isLastStream) {
          lastStreamCleanup[lastStreamCleanup.length] = cleanup;
        }
      }
    } else if (isNodeStream(stream)) {
      state.inputs = [];
      if (isReadableNodeStream(ret)) {
        finishCount += 2;
        const cleanup = pipe(ret, stream, finish, finishOnlyHandleError, { end });
        if (isReadable(stream) && isLastStream) {
          lastStreamCleanup[lastStreamCleanup.length] = cleanup;
        }
      } else if (isTransformStream(ret) || isReadableStream(ret)) {
        const toRead = ret.readable || ret;
        finishCount++;
        pumpToNode(toRead, stream, finish, { end });
      } else if (isIterable(ret)) {
        finishCount++;
        pumpToNode(ret, stream, finish, { end });
      } else {
        throw new ERR_INVALID_ARG_TYPE(
          'val', ['Readable', 'Iterable', 'AsyncIterable', 'ReadableStream', 'TransformStream'], ret);
      }
      ret = stream;
    } else if (isWebStream(stream)) {
      if (isReadableNodeStream(ret)) {
        finishCount++;
        ret = startPumpToWeb(makeAsyncIterable(ret), stream, finish, { end, reading, state });
      } else if (isReadableStream(ret) || isIterable(ret)) {
        finishCount++;
        ret = startPumpToWeb(ret, stream, finish, { end, reading, state });
      } else if (isTransformStream(ret)) {
        finishCount++;
        ret = startPumpToWeb(ret.readable, stream, finish, { end, reading, state });
      } else {
        throw new ERR_INVALID_ARG_TYPE(
          'val', ['Readable', 'Iterable', 'AsyncIterable', 'ReadableStream', 'TransformStream'], ret);
      }
    } else {
      ret = Duplex.from(stream);
    }
  }

  if (isAborted(signal) || isAborted(outerSignal)) {
    process.nextTick(abort);
  }

  return ret;
}

function pipe(src, dst, finish, finishOnlyHandleError, { end }) {
  let ended = false;
  dst.on('close', () => {
    if (!ended) {
      // Finish if the destination closes before the source has completed.
      finishOnlyHandleError(new ERR_STREAM_PREMATURE_CLOSE());
    }
  });

  src.pipe(dst, { end: false }); // If end is true we already will have a listener to end dst.

  if (end) {
    // Compat. Before node v10.12.0 stdio used to throw an error so
    // pipe() did/does not end() stdio destinations.
    // Now they allow it but "secretly" don't close the underlying fd.

    function endFn() {
      ended = true;
      dst.end();
    }

    if (isReadableFinished(src)) { // End the destination if the source has already ended.
      process.nextTick(endFn);
    } else {
      src.once('end', endFn);
    }
  } else {
    finish();
  }

  eos(src, { readable: true, writable: false }, (err) => {
    const rState = src._readableState;
    if (
      err &&
      err.code === 'ERR_STREAM_PREMATURE_CLOSE' &&
      (rState?.ended && !rState.errored && !rState.errorEmitted)
    ) {
      // Some readable streams will emit 'close' before 'end'. However, since
      // this is on the readable side 'end' should still be emitted if the
      // stream has been ended and no error emitted. This should be allowed in
      // favor of backwards compatibility. Since the stream is piped to a
      // destination this should not result in any observable difference.
      // We don't need to check if this is a writable premature close since
      // eos will only fail with premature close on the reading side for
      // duplex streams.
      src
        .once('end', finish)
        .once('error', finish);
    } else {
      finish(err);
    }
  });
  return eos(dst, { readable: false, writable: true }, finish);
}

ObjectDefineProperty(pipeline, customPromisify, {
  __proto__: null,
  enumerable: true,
  get() {
    return require('stream/promises').pipeline;
  },
});

module.exports = { pipelineImpl, pipeline };
