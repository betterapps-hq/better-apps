import { aws } from "@better-apps/provider-aws"
import { pages } from "./src/hosted/pages.ts"

export const provider = aws({ region: "us-east-2", backupRetentionDays: 1, web: "tanstack-start" })
export const app = pages(provider)
