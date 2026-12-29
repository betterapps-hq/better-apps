// The app in Storybook, with its server in the browser too, on a database and files that are kept in memory.
import { fileURLToPath } from "node:url"
import react from "@vitejs/plugin-react"
import { msw } from "msw/vite"
import { defineConfig } from "vite-plus"

const standIn = (name: string) => fileURLToPath(new URL(`standIns/${name}.ts`, import.meta.url))

export default defineConfig({
  resolve: {
    alias: [
      // What needs Node.
      { find: "./open-database.server", replacement: standIn("openDatabase") },
      { find: "drizzle-orm/sqlite-proxy/migrator", replacement: standIn("migrator") },
      { find: "./folder-storage.server.ts", replacement: standIn("folderStorage") },
      { find: "./event-delivery.server", replacement: standIn("eventDelivery") },
      { find: "./webhook-request.server.ts", replacement: standIn("webhookRequest") },
      // What TanStack Start's build step puts between a page and its server.
      { find: "@tanstack/react-start/server", replacement: standIn("startServer") },
      { find: "@tanstack/react-start", replacement: standIn("start") }
    ],
    // The Buildkit packages find the app's own components the way they do in the app's `vite.config.ts`.
    dedupe: ["@buildkitgg/shadcn"]
  },
  define: {
    "process.env.FILES_FOLDER": JSON.stringify(""),
    "process.env.BETTER_AUTH_URL": JSON.stringify("https://better-invoices.localhost"),
    // Nobody else can reach a story's server, so this keeps nothing secret.
    "process.env.BETTER_AUTH_SECRET": JSON.stringify("the secret of a server that only lives in a story"),
    "process.env.WEBHOOKS_KEY": JSON.stringify("the key of a server that only lives in a story"),
    // Amazon's own sample account. Nothing in a story reaches Amazon.
    "process.env.AWS_ACCOUNT_ID": JSON.stringify("444455556666"),
    "process.env.AWS_ACCESS_KEY_ID": JSON.stringify("AKIAIOSFODNN7EXAMPLE"),
    "process.env.AWS_SECRET_ACCESS_KEY": JSON.stringify("the key of an account that only lives in a story"),
    "process.env.AWS_SESSION_TOKEN": "undefined",
    "process.env.AWS_ROLE_TEMPLATE_URL": JSON.stringify(
      "https://better-invoices.s3.eu-west-1.amazonaws.com/role-template.json"
    )
  },
  // It finds its own `.wasm` file beside it.
  optimizeDeps: { exclude: ["@sqlite.org/sqlite-wasm"] },
  plugins: [msw(), react({ compiler: true })]
})
