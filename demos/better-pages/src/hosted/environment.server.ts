const { BETTER_AUTH_SECRET, BETTER_APPS_ORIGIN } = process.env
if (!BETTER_AUTH_SECRET || BETTER_AUTH_SECRET.length < 32 || !BETTER_APPS_ORIGIN?.startsWith("https://")) {
  throw new Error("Better Pages needs a session secret and an HTTPS origin.")
}
export const env = { VITE_PAGES_URL: BETTER_APPS_ORIGIN, BETTER_AUTH_SECRET, PAGES_DEMO: false }

// The hosted demo uses invite links. It has no outbound email account.
export async function sendEmail() {
  return { ok: false }
}
