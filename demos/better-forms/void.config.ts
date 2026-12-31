import { defineConfig } from "void/config"

const { FORMS_ZONE: zone } = process.env

export default defineConfig({
  // Webhooks go where people say, so Cloudflare checks each request like anyone else's, also one to the app's own zone.
  worker: { compatibility_flags: ["global_fetch_strictly_public"] },
  cloudflare: {
    name: "better-forms",
    assets: { binding: "ASSETS" },
    // Short links, free addresses, what custom domains point at, and custom domains. The app itself answers at the
    // address Cloudflare gives it, which needs no route.
    ...(zone ? { routes: [zone, `*.${zone}`, "*"].map((host) => ({ pattern: `${host}/*`, zone_name: zone })) } : {})
  }
})
