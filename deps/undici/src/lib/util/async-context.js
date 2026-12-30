'use strict'

// The Node.js built-in can load the async context frame. Bundled dependencies
// don't get internalBinding, so check for the flag that is set by build:node.
let asyncContextFrame = null
if (typeof esbuildDetection !== 'undefined') {
  try {
    asyncContextFrame = require('internal/async_context_frame')
  } catch {
    // The bundle was not loaded by Node.js itself.
  }
}

function runWithoutAsyncContext (fn, ...args) {
  if (!asyncContextFrame) return fn(...args)

  const previous = asyncContextFrame.exchange(undefined)
  try {
    return fn(...args)
  } finally {
    asyncContextFrame.set(previous)
  }
}

function bindAsyncContext (fn) {
  const frame = asyncContextFrame?.current()
  if (!fn || frame === undefined) return fn

  return (...args) => {
    const previous = asyncContextFrame.exchange(frame)
    try {
      return fn(...args)
    } finally {
      asyncContextFrame.set(previous)
    }
  }
}

module.exports = { runWithoutAsyncContext, bindAsyncContext }
