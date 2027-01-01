import { resolve4, resolve6, resolveCname, resolveTxt } from "node:dns/promises"
import type { DnsResolver } from "@better-apps/domains"

/** Use the app network's resolver, including in environments that restrict public DNS. */
export const azureDns: DnsResolver = {
  async resolve(name, type) {
    try {
      switch (type) {
        case "TXT":
          return (await resolveTxt(name)).map((parts) => parts.join(""))
        case "CNAME":
          return await resolveCname(name)
        case "A":
          return await resolve4(name)
        case "AAAA":
          return await resolve6(name)
      }
    } catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "ENOTFOUND" || error.code === "ENODATA")) {
        return []
      }
      throw error
    }
  }
}
