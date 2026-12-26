// The address of mentions' call. The server and the browser share this list, so nothing from the server is in it.
import type { FeatureHttp } from "better-apps"

/** Where the call is, `GET /`. An app passes it to its client. */
export const mentionsHttp = {
  listMentions: { method: "GET", path: "/", query: { limit: "number" } }
} as const satisfies FeatureHttp
