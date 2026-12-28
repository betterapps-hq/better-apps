/**
 * After how many milliseconds a run lets other work in. A database in the same process, such as SQLite in Node, answers
 * at once, so a long run would otherwise keep every request to the server waiting until it's done.
 */
const longestTurn = 10

/** Returns what a long run calls between its steps, which lets other work in once the run has kept it out for a turn. */
export function takeTurns(): () => Promise<void> {
  let turnStarted = performance.now()
  return async () => {
    if (performance.now() - turnStarted > longestTurn) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      turnStarted = performance.now()
    }
  }
}
