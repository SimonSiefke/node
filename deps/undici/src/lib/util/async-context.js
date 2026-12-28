'use strict'

// The Node.js built-in has access to the embedder's async context frame.
const asyncContextFrame = typeof internalBinding === 'function'
  ? require('internal/async_context_frame')
  : null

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
