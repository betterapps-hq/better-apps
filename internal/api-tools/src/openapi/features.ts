// Every feature with calls or routes, made with the least it needs, so its spec can be read from it. Its type leaves the
// app's choices open, such as `SchedulingFeature`, so the spec shows what any app can have.
import { scheduling, SchedulingError, type SchedulingFeature } from "@better-apps/scheduling"

/** The features with a spec, by package, each with the error it throws, which knows its codes and their statuses. */
export const features = {
  "@better-apps/scheduling": { feature: scheduling() as SchedulingFeature, error: SchedulingError }
}

/** The features whose calls have no addresses of their own yet, so they have no spec. */
export const waiting = [
  "@better-apps/approval-workflows",
  "@better-apps/attachments",
  "@better-apps/comments",
  "@better-apps/domains",
  "@better-apps/mentions",
  "@better-apps/presence",
  "@better-apps/reactions",
  "@better-apps/short-links"
]

/** Packages next to the features that answer no requests. */
export const withoutCalls = ["@better-apps/anchors"]
