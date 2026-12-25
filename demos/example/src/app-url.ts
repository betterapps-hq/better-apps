/** Where the app answers. On your machine `dev-domains.config.ts` sets `BETTER_AUTH_URL`. */
export const appUrl = new URL(process.env.BETTER_AUTH_URL ?? "https://better-invoices.localhost")
