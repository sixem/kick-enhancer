import Stream from 'mux.js/cjs/utils/stream.js'

// Preserve mux.js stream wiring and flush/reset signals. Caption events are
// separate from the original H.264 data written to the MP4 by VideoSegmentStream.
export class CaptionStream extends Stream {
  constructor() {
    super()
    this.init()
  }

  push() {}
}
