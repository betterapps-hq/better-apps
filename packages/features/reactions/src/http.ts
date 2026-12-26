// The addresses of reactions' calls. The server and the browser share this list, so nothing from the server is in it.
import type { FeatureHttp } from "better-apps"

/**
 * Where each call is, such as `PUT /subjects/:subjectType/:subjectId/reactions/:emoji/reactors/me`. An app passes it to
 * its client.
 */
export const reactionsHttp = {
  listReactions: { method: "GET", path: "/", query: { subjectIds: "list" } },
  listReactors: {
    method: "GET",
    path: "/subjects/:subjectType/:subjectId/reactions/:emoji/reactors",
    query: { limit: "number" }
  },
  getSettings: { method: "GET", path: "/subjects/:subjectType/:subjectId/settings" },
  react: { method: "PUT", path: "/subjects/:subjectType/:subjectId/reactions/:emoji/reactors/me" },
  unreact: { method: "DELETE", path: "/subjects/:subjectType/:subjectId/reactions/:emoji/reactors/me" },
  removeReactions: { method: "DELETE", path: "/subjects/:subjectType/:subjectId/reactions" },
  removeEmojiReactions: { method: "DELETE", path: "/subjects/:subjectType/:subjectId/reactions/:emoji" },
  removeUserReactions: { method: "DELETE", path: "/subjects/:subjectType/:subjectId/reactors/:userId" },
  // Below the person rather than beside `reactors/me`, since someone's id can be `me` too.
  removeReaction: { method: "DELETE", path: "/subjects/:subjectType/:subjectId/reactors/:userId/reactions/:emoji" }
} as const satisfies FeatureHttp
