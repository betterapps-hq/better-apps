// The addresses of the locations' calls. The server and the browser share this list, so nothing from the server is in it.
import type { FeatureHttp } from "better-apps"

export const locationsHttp = {
  list: { method: "GET", path: "/" },
  add: { method: "POST", path: "/" },
  update: { method: "PATCH", path: "/:locationId" },
  remove: { method: "DELETE", path: "/:locationId" },
  listUses: { method: "GET", path: "/:locationId/uses" },
  addRoom: { method: "POST", path: "/:locationId/rooms" },
  updateRoom: { method: "PATCH", path: "/rooms/:roomId" },
  removeRoom: { method: "DELETE", path: "/rooms/:roomId" }
} as const satisfies FeatureHttp
