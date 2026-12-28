import { readFileSync } from "node:fs"
import path from "node:path"
import type { Plugin } from "vite-plus"

/**
 * Runs a job of `crons` each minute in development, where Void only runs one when it's asked to. Without it, nothing
 * that waits for its time happens on your machine, such as a domain that waits for its next check.
 */
export function everyMinute(cron: string): Plugin {
  return {
    name: "form-builder:every-minute",
    apply: "serve",
    configureServer({ httpServer, config }) {
      const run = async () => {
        const address = httpServer?.address()
        if (!address || typeof address === "string") {
          return
        }
        try {
          const response = await fetch(`http://localhost:${address.port}/__void/scheduled`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              // Void makes this key when it starts.
              "x-void-dev-trigger": readFileSync(path.join(config.root, ".void/dev-trigger-token"), "utf8").trim()
            },
            body: JSON.stringify({ cron, scheduledTime: Date.now() })
          })
          if (!response.ok) {
            throw new Error(`${response.status} ${await response.text()}`)
          }
        } catch (error) {
          config.logger.error(`The job for "${cron}" failed: ${String(error)}`)
        }
      }
      httpServer?.once("listening", () => {
        const timer = setInterval(() => void run(), 60_000)
        httpServer.once("close", () => clearInterval(timer))
      })
    }
  }
}
