import { expect, screen, waitFor } from "storybook/test"

/** How many of the page's requests wait for an answer. */
let waiting = 0

/** Counts a request of the page for as long as it takes. */
export async function counted<Result>(request: () => Promise<Result>): Promise<Result> {
  waiting += 1
  try {
    return await request()
  } finally {
    waiting -= 1
  }
}

const { fetch } = globalThis
globalThis.fetch = async (...request) => counted(async () => fetch(...request))

const nextFrame = async () =>
  new Promise((resolve) => {
    requestAnimationFrame(() => setTimeout(resolve))
  })

/** Waits until a page has everything it asked for and shows it, also what it only asks for once it has the rest. */
export async function settled(): Promise<void> {
  await waitFor(() => expect(screen.queryAllByText(/^(?:Loading|Opening)\b.*…$/)).toEqual([]))
  for (let quietFrames = 0; quietFrames < 3; quietFrames = waiting > 0 ? 0 : quietFrames + 1) {
    await nextFrame()
  }
}
