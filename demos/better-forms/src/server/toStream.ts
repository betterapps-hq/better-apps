/** Sends out what's made one part at a time, when whoever downloads it is ready for the next. */
export function toStream<Part>(parts: AsyncIterable<Part>): ReadableStream<Part> {
  const iterator = parts[Symbol.asyncIterator]()
  return new ReadableStream<Part>({
    async pull(controller) {
      const { value, done } = await iterator.next()
      if (done) {
        controller.close()
      } else {
        controller.enqueue(value)
      }
    },
    async cancel() {
      await iterator.return?.()
    }
  })
}
