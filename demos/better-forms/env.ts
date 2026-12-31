import { boolean, defineEnv, string, url } from "void/env"

export default defineEnv({
  /** Where the app answers. Pages read it too, to tell the app from forms on an organization's own domain. */
  VITE_FORMS_URL: url().default("https://forms.localhost"),
  /** At least 32 characters each. Development has its own when they're left out. */
  BETTER_AUTH_SECRET: string().optional(),
  ATTACHMENTS_SECRET: string().optional(),
  /** What the secrets of webhooks are encrypted with in the database. */
  WEBHOOKS_KEY: string().optional(),
  /** Checks that whoever makes an account is a person, with Cloudflare Turnstile. Without them, nobody's checked. */
  VITE_TURNSTILE_SITE_KEY: string().optional(),
  TURNSTILE_SECRET_KEY: string().optional(),
  /** Fills an empty database with the sample café, and offers its accounts on the sign-in page. Development always does. */
  FORMS_DEMO: boolean().default(false),
  /** Serves organizations' own domains with Cloudflare for SaaS. Without them, domains are only pretend. */
  CLOUDFLARE_API_TOKEN: string().optional(),
  CLOUDFLARE_ZONE_ID: string().optional(),
  /**
   * The zone on Cloudflare that short links, free addresses and customers' domains use, such as `btap.app`. The app
   * itself stays on the address Cloudflare gives it.
   */
  FORMS_ZONE: string().optional(),
  /** What custom domains point at. `customers.` and the zone, when it's left out. */
  FORMS_CNAME_TARGET: string().optional()
})
