// The addresses of short links' calls. The server and the browser share this list, so nothing from the server is in it.
import type { FeatureHttp } from "better-apps"

/** Where each call is, such as `GET /:linkId`. An app passes it to its client. */
export const shortLinksHttp = {
  list: { method: "GET", path: "/", query: { limit: "number" } },
  create: { method: "POST", path: "/", created: "/:link.id" },
  get: { method: "GET", path: "/:linkId" },
  update: { method: "PATCH", path: "/:linkId" },
  remove: { method: "DELETE", path: "/:linkId" },
  clicksByDay: { method: "GET", path: "/:linkId/daily-clicks" },
  clickTotals: { method: "GET", path: "/click-totals", query: { linkIds: "list" } },
  clicksBy: { method: "GET", path: "/click-breakdown", query: { linkIds: "list", limit: "number" } },
  needsSignIn: { method: "GET", path: "/subjects/:subjectType/:subjectId/access" }
} as const satisfies FeatureHttp
