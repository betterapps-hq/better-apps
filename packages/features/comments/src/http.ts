// The addresses of comments' calls. The server and the browser share this list, so nothing from the server is in it.
import type { FeatureHttp } from "better-apps"

/** Who the page showed as the author. It can hold a guest's name, so it stays out of the address. */
const headers = { author: { name: "shown-author", kind: "json" } } as const

/** Where each call is, such as `GET /threads/:threadId`. An app passes it to its client. */
export const commentsHttp = {
  listThreads: {
    method: "GET",
    path: "/threads",
    query: { hasAnchor: "boolean", additionalFields: "json", limit: "number" }
  },
  createThread: { method: "POST", path: "/threads", headers, created: "/threads/:thread.id" },
  getThread: { method: "GET", path: "/threads/:threadId" },
  updateThread: { method: "PATCH", path: "/threads/:threadId", headers },
  deleteThread: { method: "DELETE", path: "/threads/:threadId", headers },
  updateAnchor: { method: "PUT", path: "/threads/:threadId/anchor", headers },
  removeAnchor: { method: "DELETE", path: "/threads/:threadId/anchor", headers },
  resolveThread: { method: "PUT", path: "/threads/:threadId/resolution", headers },
  reopenThread: { method: "DELETE", path: "/threads/:threadId/resolution", headers },
  listComments: { method: "GET", path: "/threads/:threadId/comments", query: { limit: "number" } },
  reply: { method: "POST", path: "/threads/:threadId/comments", headers, created: "/comments/:comment.id" },
  getComment: { method: "GET", path: "/comments/:commentId" },
  editComment: { method: "PATCH", path: "/comments/:commentId", headers },
  deleteComment: { method: "DELETE", path: "/comments/:commentId", headers },
  countThreads: { method: "GET", path: "/thread-counts", query: { subjectIds: "list" } },
  suggestMentions: { method: "GET", path: "/threads/:threadId/mention-suggestions" },
  suggestMentionsForNewThread: { method: "GET", path: "/subjects/:subjectType/:subjectId/mention-suggestions" }
} as const satisfies FeatureHttp
