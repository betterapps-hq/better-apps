// How many of the page's requests wait for an answer.
let waiting = 0

const { fetch } = globalThis
globalThis.fetch = async (...request) => {
  waiting += 1
  try {
    return await fetch(...request)
  } finally {
    waiting -= 1
  }
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)))

/** Waits until a page has everything it asked for and shows it, also what it only asks for once it has the rest. */
export async function settled(): Promise<void> {
  for (let quietFrames = 0; quietFrames < 3; quietFrames = waiting ? 0 : quietFrames + 1) {
    await nextFrame()
  }
}
