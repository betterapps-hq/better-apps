// What attachments asks of services outside the app, in the app's telemetry.
import type { Measure } from "better-apps"
import type { Config } from "./config.js"

/**
 * The feature's options, with each request to storage and each preview recorded: what it was and how it went, never which
 * file. Wrap them once for each call, route or event, or the same request is recorded twice.
 */
export function measured(config: Config, measure: Measure): Config {
  const { storage, previews } = config
  return {
    ...config,
    storage: {
      id: storage.id,
      put: async (key, body, options) => measure("storage.put", async () => storage.put(key, body, options)),
      get: async (key, options) => measure("storage.get", async () => storage.get(key, options)),
      head: async (key) => measure("storage.head", async () => storage.head(key)),
      delete: async (keys) => measure("storage.delete", async () => storage.delete(keys)),
      // Storage that can't sign uploads has none, which is how the feature knows.
      ...(storage.createUploadUrl && {
        createUploadUrl: async (key, options) =>
          measure("storage.createUploadUrl", async () => storage.createUploadUrl!(key, options))
      })
    },
    previews: previews && {
      ...previews,
      transform: async (args) =>
        measure("preview", async (span) => {
          const response = await previews.transform(args)
          span.setAttributes({ "http.response.status_code": response.status })
          if (response.status >= 400) {
            span.fail(String(response.status))
          }
          return response
        })
    }
  }
}
