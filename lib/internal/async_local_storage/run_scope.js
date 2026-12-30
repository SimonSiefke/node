'use strict';

const {
  SymbolDispose,
} = primordials;

const AsyncContextFrame = require('internal/async_context_frame');

class RunScope {
  #storage;
  #previousStore;
  #previousFrame;
  #frame;
  #size;
  #disposed = false;

  constructor(storage, store) {
    this.#storage = storage;
    this.#previousStore = storage.getStore();
    this.#previousFrame = AsyncContextFrame.current();
    storage.enterWith(store);
    this.#frame = AsyncContextFrame.current();
    this.#size = this.#frame?.size;
  }

  dispose() {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    // Restore the previous frame if possible. Otherwise the storage stays in
    // the current frame, and in every frame that is created from it. Frames
    // are only ever deleted from, so the same frame with the same size is
    // untouched. There is no frame if async context frames are not used.
    const frame = this.#frame;
    if (frame !== undefined && AsyncContextFrame.current() === frame && frame.size === this.#size) {
      AsyncContextFrame.set(this.#previousFrame);
    } else {
      this.#storage.enterWith(this.#previousStore);
    }
    this.#previousFrame = undefined;
    this.#frame = undefined;
  }

  [SymbolDispose]() {
    this.dispose();
  }
}

module.exports = RunScope;
