/** Runs a request that gives back why it failed, or `null`. One that breaks counts as failed too. */
export async function failureOf(request: () => Promise<string | null>): Promise<string | null> {
  try {
    return await request()
  } catch (problem) {
    console.error(problem)
    return "That didn’t go through. Check your connection and try again."
  }
}
