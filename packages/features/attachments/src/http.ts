// The addresses of attachments' calls. The server and the browser share this list, so nothing from the server is in it.
import type { FeatureHttp } from "better-apps"

/** Where each call is, such as `GET /files/:fileId`. An app passes it to its client. */
export const attachmentsHttp = {
  listFiles: { method: "GET", path: "/", query: { subjectIds: "list" } },
  listOwnFiles: { method: "GET", path: "/files", query: { limit: "number" } },
  createUpload: { method: "POST", path: "/files", created: "/files/:file.id" },
  getFile: { method: "GET", path: "/files/:fileId" },
  deleteFile: { method: "DELETE", path: "/files/:fileId" },
  completeUpload: { method: "PUT", path: "/files/:fileId/completion" },
  attach: { method: "POST", path: "/subjects/:subjectType/:subjectId/files" },
  detach: { method: "DELETE", path: "/subjects/:subjectType/:subjectId/files/:fileId" },
  reorder: { method: "PUT", path: "/subjects/:subjectType/:subjectId/file-order" },
  getSettings: { method: "GET", path: "/settings" }
} as const satisfies FeatureHttp
