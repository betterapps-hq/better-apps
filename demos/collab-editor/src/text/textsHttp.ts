// The address of the texts' call. The server and the browser share this list, so nothing from the server is in it.
import type { FeatureHttp } from "better-apps"

export const textsHttp = {
  open: { method: "POST", path: "/pages/:pageId/tickets" }
} as const satisfies FeatureHttp
