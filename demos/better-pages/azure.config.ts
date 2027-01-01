import { azure } from "@better-apps/provider-azure"
import { pages } from "./src/hosted/pages.ts"

export const provider = azure({ region: "australiaeast", web: "tanstack-start" })
export const app = pages(provider)
