import cloudflare from "@astrojs/cloudflare"
import sitemap from "@astrojs/sitemap"
import { defineConfig, fontProviders } from "astro/config"

const oneFile = (src: string, weight: string): { variants: [{ src: [string]; weight: string; style: "normal" }] } => ({
  variants: [{ src: [src], weight, style: "normal" }]
})

export default defineConfig({
  site: "https://betterapps.io",
  // Every page is a static file. Only the address that takes signups runs on the server, and it keeps no sessions.
  adapter: cloudflare({ imageService: "compile", prerenderEnvironment: "node" }),
  session: false,
  devToolbar: { enabled: false },
  integrations: [sitemap()],
  fonts: [
    {
      provider: fontProviders.local(),
      name: "Gabarito",
      cssVariable: "--font-display",
      fallbacks: ["sans-serif"],
      options: oneFile("@fontsource-variable/gabarito/files/gabarito-latin-wght-normal.woff2", "400 900")
    },
    {
      provider: fontProviders.local(),
      name: "Instrument Sans",
      cssVariable: "--font-text",
      fallbacks: ["sans-serif"],
      options: oneFile("@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2", "400 700")
    },
    {
      provider: fontProviders.local(),
      name: "JetBrains Mono",
      cssVariable: "--font-code",
      fallbacks: ["monospace"],
      options: oneFile("@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2", "100 800")
    },
    {
      provider: fontProviders.local(),
      name: "Fraunces",
      cssVariable: "--font-flowers",
      fallbacks: ["serif"],
      options: oneFile("@fontsource-variable/fraunces/files/fraunces-latin-opsz-normal.woff2", "100 900")
    }
  ],
  // The workspace installs one flat node_modules, where the built pages would find an older `cookie` than Astro's own.
  vite: { environments: { prerender: { resolve: { noExternal: ["cookie"] } } } }
})
