import type { RoomBinding } from "@better-apps/collaboration"
import { dispatchRoomRequest, type RoomNamespace } from "@better-apps/collaboration/cloudflare"
import { dnsOverHttps } from "@better-apps/domains"
import { cloudflareHostnames } from "@better-apps/hostnames-cloudflare"
import { r2Storage, type R2BucketLike } from "@better-apps/storage-r2"
import type { D1Database } from "@cloudflare/workers-types"
import type { DeploymentProvider } from "better-apps"
import { controls, workerBindings } from "./controls.js"
import { databases } from "./databases.js"
import { planCloudflare } from "./plan.js"

/** Bindings on the app's Worker. */
export interface CloudflareBindings {
  COLLABORATION_ROOM?: RoomNamespace
  BETTER_APPS_ROOM_KEY?: string
  DB?: D1Database
  FILES?: R2BucketLike
  BETTER_APPS_WEBHOOK_KEY?: string
  CLOUDFLARE_API_TOKEN?: string
  CLOUDFLARE_ZONE_ID?: string
  CLOUDFLARE_ZONE?: string
  CLOUDFLARE_CNAME_TARGET?: string
}

export interface CloudflareOptions {
  /** Include this account in resource names without contacting Cloudflare. */
  accountId?: string
  storage?: { name: string; existing?: never } | { existing: { bucketName: string }; name?: never }
  /** Supply the Worker's environment at runtime. Offline plans never call this function. */
  bindings?: () => CloudflareBindings
}

/** Plan a deployment or use the existing bindings of a self-hosted Worker. */
export function cloudflare(options: CloudflareOptions = {}): DeploymentProvider {
  const bindings = options.bindings ?? workerBindings
  function required<K extends keyof CloudflareBindings>(key: K) {
    const value = bindings?.()[key]
    if (!value) {
      throw new Error(`Set the ${key} binding on the Cloudflare Worker.`)
    }
    return value
  }
  return {
    name: "Cloudflare",
    databases: databases(bindings),
    plan: (target) => planCloudflare(options, target),
    ...controls(options),
    binding(key) {
      switch (key) {
        case "storage":
          return r2Storage({ bucket: required("FILES") })
        case "rooms":
          return ((request) => {
            if (!request) {
              throw new Error("Pass the incoming Worker request when opening a Collaboration room.")
            }
            const rooms = required("COLLABORATION_ROOM")
            return {
              origin: new URL(request.url).origin,
              secret: required("BETTER_APPS_ROOM_KEY"),
              request: (url, init) => dispatchRoomRequest(rooms, new Request(url, init))
            }
          }) satisfies RoomBinding
        case "webhookKey":
          return required("BETTER_APPS_WEBHOOK_KEY")
        case "dns":
          return dnsOverHttps()
        case "hostnames":
          return cloudflareHostnames({
            apiToken: required("CLOUDFLARE_API_TOKEN"),
            zoneId: required("CLOUDFLARE_ZONE_ID"),
            zone: required("CLOUDFLARE_ZONE"),
            target: required("CLOUDFLARE_CNAME_TARGET")
          })
      }
    }
  }
}
