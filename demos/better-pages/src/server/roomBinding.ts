import { dispatchRoomRequest, upgradeRoom, type RoomNamespace } from "@better-apps/collaboration/cloudflare"

async function rooms() {
  const { env } = (await import("cloudflare:workers")) as unknown as { env: { PAGE_ROOM: RoomNamespace } }
  return env.PAGE_ROOM
}

export async function dispatch(request: Request) {
  return dispatchRoomRequest(await rooms(), request)
}
export async function upgrade(request: Request, origin: string) {
  return upgradeRoom(await rooms(), request, origin)
}
