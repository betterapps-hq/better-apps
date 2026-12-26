import type { APIRoute } from "astro"
import { env } from "cloudflare:workers"
import { handleSignup } from "../../server/waitlist.ts"

export const prerender = false

export const POST: APIRoute = ({ request, clientAddress }) =>
  handleSignup(request, {
    apiKey: env.RESEND_API_KEY,
    segmentId: env.WAITLIST_SEGMENT_ID,
    isAllowed: async () => (await env.SIGNUP_LIMIT.limit({ key: clientAddress })).success
  })
