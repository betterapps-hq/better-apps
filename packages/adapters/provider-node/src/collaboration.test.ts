import { spawn } from "node:child_process"
import { once, EventEmitter } from "node:events"
import { createServer } from "node:http"
import { connect, createServer as tcp, type AddressInfo } from "node:net"
import { afterEach, expect, it, vi } from "vite-plus/test"
import { forwardRooms, runRooms } from "./collaboration.js"

vi.mock("node:child_process", () => ({ spawn: vi.fn<typeof spawn>() }))
const origin = "https://app.test"
const path = "/rooms/" + "a".repeat(64) + "/connections"
afterEach(() => {
  vi.unstubAllEnvs()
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
      const [data] = await once(socket, "data")
      return String(data)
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
  } finally {
    http.close()
    room.close()
  }
})
it("restarts a stopped owner only while the application is running", async () => {
  vi.useFakeTimers()
  const child = Object.assign(new EventEmitter(), { kill: vi.fn<(signal: string) => void>() })
  vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>)
  vi.stubEnv("BETTER_APPS_PG_HOST", "127.0.0.1")
  vi.stubEnv("BETTER_APPS_PG_USER", "writer")
  vi.stubEnv("BETTER_APPS_PG_PASSWORD", "pass@word")
  vi.stubEnv("BETTER_AUTH_SECRET", "s".repeat(32))
  const stop = await runRooms(createServer(), origin)
  expect(spawn).toHaveBeenCalledWith(
    "./rooms",
    [],
    expect.objectContaining({
      env: {
        COLLAB_ORIGIN: origin,
        COLLAB_SECRET: expect.stringMatching(/^[a-f0-9]{64}$/),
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
