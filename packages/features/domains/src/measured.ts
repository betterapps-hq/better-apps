// What domains asks of services outside the app, in the app's telemetry.
import type { Measure } from "better-apps"
import type { Config } from "./config.js"

/**
 * The feature's options, with each request to the provider and each DNS lookup recorded: what it was and how it went,
 * never which hostname. Wrap them once for each call or event, or the same request is recorded twice.
 */
export function measured(config: Config, measure: Measure): Config {
  const { provider, dns } = config
  return {
    ...config,
    provider: provider && {
      zone: provider.zone,
      routing: (hostname) => provider.routing(hostname),
      create: async (hostname) => measure("provider.create", async () => provider.create(hostname)),
      get: async (id) => measure("provider.get", async () => provider.get(id)),
      refresh: async (id) => measure("provider.refresh", async () => provider.refresh(id)),
      remove: async (id) => measure("provider.remove", async () => provider.remove(id))
    },
    dns: { resolve: async (name, type) => measure("dns.resolve", async () => dns.resolve(name, type)) }
  }
}
