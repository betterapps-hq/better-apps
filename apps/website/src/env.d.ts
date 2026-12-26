/// <reference types="astro/client" />

/** What cloudflare.config.ts gives the server. */
declare module "cloudflare:workers" {
  export const env: {
    RESEND_API_KEY: string
    WAITLIST_SEGMENT_ID: string
    SIGNUP_LIMIT: { limit: (options: { key: string }) => Promise<{ success: boolean }> }
  }
}
