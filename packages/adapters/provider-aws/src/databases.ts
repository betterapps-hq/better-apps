import { postgres } from "@better-apps/provider-node"
import type { DatabaseCapabilities } from "better-apps"

export const databases: DatabaseCapabilities = { defaultEngine: "postgres", engines: { postgres } }
