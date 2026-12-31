/** Why something wasn't done, for whoever tried. */
export const refusalWords = (error: Error): string =>
  // A browser without a connection says only "Failed to fetch".
  error instanceof TypeError ? "There’s no connection. Check it, and try again." : error.message
