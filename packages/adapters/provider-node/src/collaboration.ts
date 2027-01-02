import { spawn } from "node:child_process"
import { createHmac } from "node:crypto"
import type { Server } from "node:http"
import { connect } from "node:net"
import { connection, required } from "./environment.js"

/** The application port serves upgrades only. Room administration stays on loopback. */
export function forwardRooms(http: Server, origin: string, port = 8091) {
  http.on("upgrade", (request, socket, head) => {
    const headers = request.headers
    const path = request.url
    const key = headers["sec-websocket-key"]
    const protocols = headers["sec-websocket-protocol"]
    if (
      request.method !== "GET" ||
      !path ||
      !/^\/rooms\/[a-f0-9]{64}\/connections$/.test(path) ||
      headers.upgrade?.toLowerCase() !== "websocket" ||
      headers.origin !== origin ||
      !key ||
      !/^[A-Za-z0-9+/]{22}==$/.test(key) ||
      !protocols ||
      !/^better-apps-collaboration, *ticket\.[a-zA-Z0-9_-]{16,128}$/.test(protocols)
    ) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n")
      return
    }
    const peer = connect(port, "127.0.0.1", () => {
      peer.setNoDelay()
      peer.write(
        [
          "GET " + path + " HTTP/1.1",
          "Host: 127.0.0.1:" + port,
          "Connection: Upgrade",
          "Upgrade: websocket",
          "Origin: " + origin,
          "Sec-WebSocket-Version: 13",
          "Sec-WebSocket-Key: " + key,
          "Sec-WebSocket-Protocol: " + protocols,
          "",
          ""
        ].join("\r\n")
      )
      if (head.length) {
        peer.write(head)
      }
      socket.pipe(peer).pipe(socket)
    })
    socket.on("error", () => peer.destroy())
    peer.on("error", () => socket.destroy())
    socket.on("close", () => peer.destroy())
    peer.on("close", () => socket.destroy())
  })
}

/** One owner per PostgreSQL database. A replacement waits for the old revision's advisory lock. */
export function runRooms(http: Server, origin: string) {
  const db = connection()
  const url = new URL("postgresql://" + db.host + ":" + db.port + "/" + db.database)
  url.username = db.user
  url.password = db.password
  url.searchParams.set("sslmode", db.ssl ? "verify-full" : "disable")
  if (process.env.BETTER_APPS_PG_CA) {
    url.searchParams.set("sslrootcert", process.env.BETTER_APPS_PG_CA)
  }
  const env = {
    DATABASE_URL: url.href,
    COLLAB_ORIGIN: origin,
    COLLAB_SECRET: createHmac("sha256", required("BETTER_AUTH_SECRET"))
      .update("better-apps/collaboration")
      .digest("hex")
  }
  forwardRooms(http, origin)
  let stopping = false
  let retry: ReturnType<typeof setTimeout> | undefined
  function start() {
    const child = spawn("./rooms", [], { env, stdio: ["ignore", "inherit", "inherit"] })
    child.once("close", () => {
      if (!stopping) {
        retry = setTimeout(restart, 1000)
      }
    })
    return child
  }
  let active = start()
  function restart() {
    active = start()
  }
  return () => {
    stopping = true
    clearTimeout(retry)
    active.kill("SIGTERM")
  }
}
