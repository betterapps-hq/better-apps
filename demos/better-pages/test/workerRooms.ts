import { env } from "./workers"
import { createNamespace } from "./workers/durableObjects"

export async function openRooms() {
  const { PageRoom } = await import("../src/worker")
  return createNamespace(PageRoom as never, env)
}

export { upgrade } from "../src/server/roomBinding"
