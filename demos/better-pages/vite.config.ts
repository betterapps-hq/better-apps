import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, lazyPlugins } from "vite-plus"
import { voidPlugin } from "void"

// Stories lead to modules that only Storybook has. One that can't be found ends the search for all the others.
const entries = ["src/**/*.{ts,tsx}", "!src/**/*.{stories,test}.{ts,tsx}"]
// Looking through the entries misses these.
const include = [
  "@buildkitgg/shadcn",
  "@buildkitgg/shadcn-alerts-manager",
  "@buildkitgg/shadcn-modals-manager",
  "@buildkitgg/shadcn-theme",
  "lucide-react"
]

export default defineConfig({
  // `@buildkitgg/shadcn` is generated inside this app, but the hoisted Buildkit packages built on it sit at the repo
  // root, where they can't find it. Resolve it from the app for everyone.
  resolve: { dedupe: ["@buildkitgg/shadcn"] },
  // The generated components import their own CSS, which a Worker can't load, so server rendering bundles them and the
  // Buildkit packages built on them.
  ssr: { noExternal: [/^@buildkitgg\/shadcn/] },
  // Only the server uses Void, whose command-line tools can't be bundled for a browser.
  optimizeDeps: { exclude: ["void"] },
  // Finds every page's packages before the first request. Finding one while a page renders would load React twice.
  environments: { client: { optimizeDeps: { entries, include } }, ssr: { optimizeDeps: { entries, include } } },
  plugins: lazyPlugins(() => [
    voidPlugin(),
    tanstackStart({ router: { quoteStyle: "double", semicolons: false } }),
    react({ compiler: true })
  ])
})
