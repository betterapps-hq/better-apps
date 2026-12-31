// The addresses of the notes' calls. The server and the browser share this list, so nothing from the server is in it.
import type { FeatureHttp } from "better-apps"

export const notesHttp = {
  list: { method: "GET", path: "/" },
  add: { method: "POST", path: "/" }
} as const satisfies FeatureHttp
