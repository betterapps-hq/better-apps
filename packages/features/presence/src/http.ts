// The address of presence's call. The server and the browser share this list, so nothing from the server is in it.
import type { FeatureHttp } from "better-apps"

/** Where the call is, `POST /subjects/:subjectType/:subjectId/tickets`. An app passes it to its client. */
export const presenceHttp = {
  connect: { method: "POST", path: "/subjects/:subjectType/:subjectId/tickets" }
} as const satisfies FeatureHttp
