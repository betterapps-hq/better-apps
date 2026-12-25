/** Where the app answers: `BETTER_AUTH_URL`, or the dev server's or preview's address on your machine. */
export const appUrl = new URL(
  process.env.BETTER_AUTH_URL ??
    `http://better-invoices.localhost:${process.env.NODE_ENV === "production" ? 4191 : 4190}`
)
