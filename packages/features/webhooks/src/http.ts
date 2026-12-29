// The addresses of webhooks' calls. The server and the browser share this list, so nothing from the server is in it.
import type { FeatureHttp } from "better-apps"

/** Where each call is, such as `GET /destinations/:destinationId`. An app passes it to its client. */
export const webhooksHttp = {
  listEventTypes: { method: "GET", path: "/event-types" },
  getEventType: { method: "GET", path: "/event-types/:type" },
  listQueueTypes: { method: "GET", path: "/queue-types" },
  getQueueType: { method: "GET", path: "/queue-types/:type" },
  list: { method: "GET", path: "/destinations", query: { status: "list", metadata: "json", limit: "number" } },
  create: { method: "POST", path: "/destinations", created: "/destinations/:destination.id" },
  get: { method: "GET", path: "/destinations/:destinationId" },
  update: { method: "PATCH", path: "/destinations/:destinationId" },
  remove: { method: "DELETE", path: "/destinations/:destinationId" },
  listSecrets: { method: "GET", path: "/destinations/:destinationId/secrets" },
  rotateSecret: {
    method: "POST",
    path: "/destinations/:destinationId/secrets",
    created: "/destinations/:secret.destinationId/secrets/:secret.id"
  },
  getSecret: { method: "GET", path: "/destinations/:destinationId/secrets/:secretId" },
  removeSecret: { method: "DELETE", path: "/destinations/:destinationId/secrets/:secretId" },
  listDeliveries: {
    method: "GET",
    path: "/destinations/:destinationId/deliveries",
    query: { status: "list", limit: "number" }
  },
  sendTest: {
    method: "POST",
    path: "/destinations/:destinationId/deliveries",
    created: "/deliveries/:delivery.id"
  },
  listSubjectDeliveries: { method: "GET", path: "/deliveries", query: { status: "list", limit: "number" } },
  getDelivery: { method: "GET", path: "/deliveries/:deliveryId" },
  listAttempts: { method: "GET", path: "/deliveries/:deliveryId/attempts", query: { limit: "number" } },
  resend: {
    method: "POST",
    path: "/deliveries/:deliveryId/attempts",
    created: "/deliveries/:attempt.deliveryId/attempts/:attempt.id"
  },
  getAttempt: { method: "GET", path: "/deliveries/:deliveryId/attempts/:attemptId" },
  listSources: { method: "GET", path: "/sources" },
  getSource: { method: "GET", path: "/sources/:source" },
  // Its senders `POST` to the same address, which is a route of the feature.
  listSourceEvents: {
    method: "GET",
    path: "/sources/:source/received-events",
    query: { status: "list", limit: "number" }
  },
  listConnections: { method: "GET", path: "/connections", query: { limit: "number" } },
  createConnection: { method: "POST", path: "/connections", created: "/connections/:connection.id" },
  getConnection: { method: "GET", path: "/connections/:connectionId" },
  updateConnection: { method: "PATCH", path: "/connections/:connectionId" },
  removeConnection: { method: "DELETE", path: "/connections/:connectionId" },
  listConnectionSecrets: { method: "GET", path: "/connections/:connectionId/secrets" },
  addConnectionSecret: {
    method: "POST",
    path: "/connections/:connectionId/secrets",
    created: "/connections/:secret.connectionId/secrets/:secret.id"
  },
  getConnectionSecret: { method: "GET", path: "/connections/:connectionId/secrets/:secretId" },
  removeConnectionSecret: { method: "DELETE", path: "/connections/:connectionId/secrets/:secretId" },
  // A customer's system `POST`s to the same address.
  listConnectionEvents: {
    method: "GET",
    path: "/connections/:connectionId/received-events",
    query: { status: "list", limit: "number" }
  },
  getReceivedEvent: { method: "GET", path: "/received-events/:receivedEventId" },
  updateReceivedEvent: { method: "PATCH", path: "/received-events/:receivedEventId" }
} as const satisfies FeatureHttp
