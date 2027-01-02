import type { FeatureHttp } from "better-apps"

export const collaborationHttp = {
  connect: { method: "POST", path: "/subjects/:subjectType/:subjectId/tickets" }
} as const satisfies FeatureHttp
