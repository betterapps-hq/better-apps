type Binding = { getByName(name: string): { fetch(request: Request): Promise<Response> } }
export async function dispatch(request: Request) {
  const url = new URL(request.url)
  const id = /^\/rooms\/([a-f0-9]{64})(?:\/|$)/.exec(url.pathname)?.[1]
  if (!id) {
    return new Response(null, { status: 404 })
  }
  const { env } = (await import("cloudflare:workers")) as unknown as { env: { PAGE_ROOM: Binding } }
  return env.PAGE_ROOM.getByName(id).fetch(request)
}
export async function upgrade(req: Request, origin: string) {
  if (
    req.method !== "GET" ||
    req.headers.get("origin") !== origin ||
    req.headers.get("upgrade")?.toLowerCase() !== "websocket" ||
    !/^\/rooms\/[a-f0-9]{64}\/connections$/.test(new URL(req.url).pathname)
  ) {
    return new Response(null, { status: 403 })
  }
  return dispatch(req)
}
