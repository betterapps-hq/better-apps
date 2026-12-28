import { defineConfig } from "void/config"

const { FORMS_ZONE: zone } = process.env

export default defineConfig({
  cloudflare: {
    name: "better-forms",
    assets: { binding: "ASSETS" },
    // Short links, free addresses, what custom domains point at, and custom domains. The app itself answers at the
    // address Cloudflare gives it, which needs no route.
    ...(zone ? { routes: [zone, `*.${zone}`, "*"].map((host) => ({ pattern: `${host}/*`, zone_name: zone })) } : {})
  }
})
