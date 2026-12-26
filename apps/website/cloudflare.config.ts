import { bindings, defineConfig } from "cf/config"

export default defineConfig({
  worker: {
    name: "better-apps-website",
    compatibilityDate: "2026-12-01",
    domains: ["betterapps.io"],
    assets: { notFoundHandling: "404-page" },
    observability: { enabled: true },
    env: {
      RESEND_API_KEY: bindings.secret(),
      /** The "Better Apps Cloud waitlist" segment in Resend. */
      WAITLIST_SEGMENT_ID: bindings.text("b12efb4d-ce67-460a-b39b-ee927e05af76"),
      SIGNUP_LIMIT: bindings.rateLimit({ namespace: "4210", simple: { limit: 5, period: 60 } })
    }
  }
})
