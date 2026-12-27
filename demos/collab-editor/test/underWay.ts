// What the site is still answering. That takes real time, which skipping ahead with the clock doesn't give it.
let requests = 0

/** Counts a request to the site for as long as it takes. */
export async function underWay<Result>(answer: () => Promise<Result>): Promise<Result> {
  requests += 1
  try {
    return await answer()
  } finally {
    requests -= 1
  }
}

export const isAnswering = () => requests > 0
