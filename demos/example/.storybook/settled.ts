import { isUnderway } from "../test/visitor"

// How many of the page's requests are on their way. The server only knows of one once it's there, and of a server
// function that a page runs there without a request.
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

const nextFrame = async () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)))

/** Whether something is fading or moving, other than what never stops, such as a spinner. */
const isMoving = () =>
  document
    .getAnimations()
    .some(({ playState, effect }) => playState === "running" && effect?.getComputedTiming().endTime !== Infinity)

const isChanging = () => waiting > 0 || isUnderway() || isMoving()

/**
 * Waits until a page has everything it asked for and shows it, also what it only asks for once it has the rest. A story
 * that holds a request back has to end it first.
 */
export async function settled(): Promise<void> {
  for (let quietFrames = 0; quietFrames < 3; quietFrames = isChanging() ? 0 : quietFrames + 1) {
    await nextFrame()
  }
}
