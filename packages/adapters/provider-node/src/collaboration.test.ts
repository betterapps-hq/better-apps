import { spawn } from "node:child_process"
import { once, EventEmitter } from "node:events"
import { createServer } from "node:http"
import { connect, createServer as tcp, type AddressInfo } from "node:net"
import { resolve } from "node:path"
import { afterEach, expect, it, vi } from "vite-plus/test"
import { forwardRooms, roomOptions, roomsReady, runRooms } from "./collaboration.js"

vi.mock("node:child_process", () => ({ spawn: vi.fn<typeof spawn>() }))
const origin = "https://app.test"
const path = "/rooms/" + "a".repeat(64) + "/connections"
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
it("forwards only room upgrades from the application origin and strips credentials", async () => {
  const http = createServer()
  let forwarded = ""
  const room = tcp((socket) =>
    socket.once("data", (data) => {
      forwarded = data.toString()
      socket.end("HTTP/1.1 101 Switching Protocols\r\n\r\n")
    })
  )
  room.listen(0, "127.0.0.1")
  await once(room, "listening")
  forwardRooms(http, origin, (room.address() as AddressInfo).port)
  http.listen(0, "127.0.0.1")
  await once(http, "listening")
  async function request(url: string, site: string) {
    const socket = connect((http.address() as AddressInfo).port, "127.0.0.1")
    try {
      socket.write(
        [
          "GET " + url + " HTTP/1.1",
          "Host: app.test",
          "Connection: Upgrade",
          "Upgrade: websocket",
          "Origin: " + site,
          "Cookie: secret",
          "Sec-WebSocket-Key: " + "a".repeat(22) + "==",
          "Sec-WebSocket-Protocol: better-apps-collaboration, ticket." + "a".repeat(32),
          "",
          ""
        ].join("\r\n")
      )
      let response = ""
      socket.on("data", (data) => {
        response += data.toString()
      })
      await once(socket, "end")
      return response
    } finally {
      socket.destroy()
    }
  }
  try {
    expect(await request(path, "https://other.test")).toContain("403")
    expect(await request("/rooms/control", origin)).toContain("403")
    expect(forwarded).toBe("")
    expect(await request(path, origin)).toContain("101")
    expect(forwarded).toContain("GET " + path + " HTTP/1.1")
    expect(forwarded).not.toContain("Cookie")
    // A room process can restart between the health probe and the next browser upgrade.
    room.close()
    await once(room, "close")
    expect(await request(path, origin)).toBe("")
  } finally {
    http.close()
    if (room.listening) {
      room.close()
    }
  }
})
it("keeps the app out of rotation until the local room server reports ready", async () => {
  const probe = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new TypeError("not listening"))
    .mockResolvedValueOnce(new Response("ok", { status: 503 }))
    .mockResolvedValueOnce(new Response("starting"))
    .mockResolvedValueOnce(new Response("ok"))
  vi.stubGlobal("fetch", probe)
  expect(await roomsReady()).toBe(false)
  expect(await roomsReady()).toBe(false)
  expect(await roomsReady()).toBe(false)
  expect(await roomsReady()).toBe(true)
  expect(probe).toHaveBeenCalledWith("http://127.0.0.1:8091/health", { signal: expect.any(AbortSignal) })
})

it("restarts a stopped owner only while the application is running", async () => {
  vi.useFakeTimers()
  const child = Object.assign(new EventEmitter(), { kill: vi.fn<(signal: string) => void>() })
  vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>)
  vi.stubEnv("BETTER_APPS_PG_HOST", "127.0.0.1")
  vi.stubEnv("BETTER_APPS_PG_USER", "writer")
  vi.stubEnv("BETTER_APPS_PG_PASSWORD", "pass@word")
  vi.stubEnv("BETTER_AUTH_SECRET", "s".repeat(32))
  vi.stubEnv("BETTER_APPS_ORIGIN", origin)
  const binding = roomOptions()
  expect(binding.origin).toBe("http://127.0.0.1:8091")
  expect(binding.socketOrigin).toBe(origin)
  expect(binding.secret).toMatch(/^[a-f0-9]{64}$/)
  const stop = await runRooms(createServer(), origin)
  expect(spawn).toHaveBeenCalledWith(
    resolve("rooms"),
    [],
    expect.objectContaining({
      env: {
        COLLAB_ORIGIN: origin,
        COLLAB_SECRET: binding.secret,
        DATABASE_URL: "postgresql://writer:pass%40word@127.0.0.1:5432/betterapps?sslmode=disable"
      }
    })
  )
  child.emit("close")
  vi.advanceTimersByTime(1000)
  expect(spawn).toHaveBeenCalledTimes(2)
  stop()
  expect(child.kill).toHaveBeenCalledWith("SIGTERM")
  child.emit("close")
  vi.advanceTimersByTime(2000)
  expect(spawn).toHaveBeenCalledTimes(2)
})
