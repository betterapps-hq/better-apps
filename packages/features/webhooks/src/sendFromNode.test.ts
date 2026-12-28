import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from "node:http"
import { createServer as createHttpsServer } from "node:https"
import type { AddressInfo, Server } from "node:net"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { createCertificate } from "../test/certificate.js"
import { SendError } from "./sendError.js"
import { createNodeSend, type Lookup } from "./sendFromNode.js"

const servers: Server[] = []

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.close()
    if ("closeAllConnections" in server) {
      ;(server as ReturnType<typeof createHttpServer>).closeAllConnections()
    }
  }
})

type Handler = (request: IncomingMessage, response: ServerResponse) => void

/** Starts a server on this computer. `secure` has the hostname that its certificate is for. */
async function serve(handler: Handler, secure?: string) {
  const certificate = secure === undefined ? undefined : createCertificate(secure)
  const server = certificate ? createHttpsServer(certificate, handler) : createHttpServer(handler)
  let connections = 0
  server.on("connection", () => {
    connections += 1
  })
  servers.push(server)
  await new Promise<void>((resolve) => void server.listen(0, "127.0.0.1", resolve))
  return {
    port: (server.address() as AddressInfo).port,
    ca: certificate?.cert,
    get connections() {
      return connections
    }
  }
}

const found = (...addresses: string[]): Lookup =>
  vi.fn<Lookup>(async () => addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })))

const request = (url: string, timeoutMs = 5000, maxAnswerBytes = 1024) => ({
  url,
  headers: { "Webhook-Id": "1" },
  body: "{}",
  timeoutMs,
  maxAnswerBytes
})
const codeOf = async (work: Promise<unknown>) =>
  work.then(
    () => "answered",
    (error: unknown) => (error instanceof SendError ? error.code : error)
  )

const local = "127.0.0.1"

describe("a receiver on the internet", () => {
  it("gets the request, and its answer comes back", async () => {
    let got: unknown
    const server = await serve((incoming, response) => {
      let body = ""
      incoming.on("data", (part) => (body += String(part)))
      incoming.on("end", () => {
        got = {
          method: incoming.method,
          url: incoming.url,
          id: incoming.headers["webhook-id"],
          host: incoming.headers.host,
          body
        }
        response.writeHead(202, { "Retry-After": "120" }).end("thank you")
      })
    }, "hooks.example.com")
    const send = createNodeSend({ allowLocal: true, lookup: found(local), ca: server.ca })
    const text = '{"text":"é"}'
    const answer = await send({ ...request(`https://hooks.example.com:${server.port}/a?b=c`), body: text })
    expect(answer).toEqual({ statusCode: 202, body: "thank you", retryAfter: 120 })
    expect(got).toEqual({
      method: "POST",
      url: "/a?b=c",
      id: "1",
      host: `hooks.example.com:${server.port}`,
      body: text
    })
  })

  it("is refused without the right certificate", async () => {
    const server = await serve((_, response) => void response.end(), "hooks.example.com")
    const url = `https://hooks.example.com:${server.port}/`
    // Nobody vouches for it.
    expect(await codeOf(createNodeSend({ allowLocal: true, lookup: found(local) })(request(url)))).toBe("UNREACHABLE")
    // It's for another hostname.
    const send = createNodeSend({ allowLocal: true, lookup: found(local), ca: server.ca })
    expect(await codeOf(send(request(`https://other.example.com:${server.port}/`)))).toBe("UNREACHABLE")
    expect(await codeOf(send(request(url)))).toBe("answered")
  })

  it("is refused without the right certificate, also when the app turned that check off for itself", async () => {
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0")
    const server = await serve((_, response) => void response.end(), "hooks.example.com")
    const send = createNodeSend({ allowLocal: true, lookup: found(local) })
    expect(await codeOf(send(request(`https://hooks.example.com:${server.port}/`)))).toBe("UNREACHABLE")
    vi.unstubAllEnvs()
  })

  it("sends nobody elsewhere: a redirect is the answer", async () => {
    const target = await serve((_, response) => void response.end())
    const server = await serve(
      (_, response) => void response.writeHead(307, { Location: `http://127.0.0.1:${target.port}/` }).end()
    )
    const send = createNodeSend({ allowLocal: true })
    expect(await send(request(`http://127.0.0.1:${server.port}/`))).toMatchObject({ statusCode: 307 })
    expect(target.connections).toBe(0)
  })
})

describe("a private address", () => {
  const send = (lookup: Lookup) => createNodeSend({ allowLocal: false, lookup })

  it.each([[local], ["10.0.0.5"], ["169.254.169.254"], ["::1"], ["::ffff:127.0.0.1"], ["fd00::1"], ["0.0.0.0"]])(
    "isn't connected to when a hostname points at %s",
    async (address) => {
      const server = await serve((_, response) => void response.end())
      expect(await codeOf(send(found(address))(request(`http://hooks.example.com:${server.port}/`)))).toBe(
        "BLOCKED_ADDRESS"
      )
      expect(server.connections).toBe(0)
    }
  )

  it("isn't connected to when it's one of several", async () => {
    const server = await serve((_, response) => void response.end())
    for (const lookup of [found("1.1.1.1", local), found(local, "1.1.1.1"), found("2606:4700:4700::1111", "::1")]) {
      expect(await codeOf(send(lookup)(request(`http://hooks.example.com:${server.port}/`)))).toBe("BLOCKED_ADDRESS")
    }
    expect(server.connections).toBe(0)
  })

  it.each([
    "127.0.0.1",
    "127.1",
    "0x7f.1",
    "0177.0.0.1",
    "2130706433",
    "0",
    "[::1]",
    "[::ffff:127.0.0.1]",
    "[::ffff:7f00:1]"
  ])("isn't connected to when it's written out as %s", async (host) => {
    const server = await serve((_, response) => void response.end())
    const lookup = found("1.1.1.1")
    expect(await codeOf(send(lookup)(request(`http://${host}:${server.port}/`)))).toBe("BLOCKED_ADDRESS")
    expect(server.connections).toBe(0)
  })

  it("is what this computer's own names point at", async () => {
    const server = await serve((_, response) => void response.end())
    const real = createNodeSend({ allowLocal: false })
    expect(await codeOf(real(request(`http://localhost:${server.port}/`)))).toBe("BLOCKED_ADDRESS")
    expect(server.connections).toBe(0)
  })
})

describe("a hostname whose answer changes", () => {
  it("is looked up once for each request, and that answer is the one it connects to", async () => {
    const server = await serve((_, response) => void response.end())
    const answers = [local, "192.0.2.1"]
    const lookup = vi.fn<Lookup>(async () => [{ address: answers.shift()!, family: 4 }])
    const send = createNodeSend({ allowLocal: true, lookup })
    const url = `http://hooks.example.com:${server.port}/`
    expect(await codeOf(send(request(url)))).toBe("answered")
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(server.connections).toBe(1)
  })

  it("is checked again for the next request", async () => {
    const server = await serve((_, response) => void response.end())
    const lookup = found(local)
    const url = `http://hooks.example.com:${server.port}/`
    // The first is from before the app stopped allowing local addresses.
    expect(await codeOf(createNodeSend({ allowLocal: true, lookup })(request(url)))).toBe("answered")
    expect(await codeOf(createNodeSend({ allowLocal: false, lookup })(request(url)))).toBe("BLOCKED_ADDRESS")
    expect(server.connections).toBe(1)
  })
})

describe("a receiver that doesn't answer well", () => {
  const send = createNodeSend({ allowLocal: true })
  const url = (server: { port: number }) => `http://127.0.0.1:${server.port}/`

  it("is given up on after the time it has, wherever it stops", async () => {
    const silent = await serve(() => undefined)
    expect(await codeOf(send(request(url(silent), 200)))).toBe("TIMEOUT")
    const slow = await serve((_, response) => {
      response.writeHead(200)
      const timer = setInterval(() => response.write("."), 20)
      response.on("close", () => clearInterval(timer))
    })
    expect(await codeOf(send(request(url(slow), 200)))).toBe("TIMEOUT")
    const stuck = createNodeSend({ allowLocal: true, lookup: async () => new Promise(() => undefined) })
    expect(await codeOf(stuck(request("http://hooks.example.com/", 200)))).toBe("TIMEOUT")
  })

  it("is only heard for the first kilobyte", async () => {
    let written = 0
    const server = await serve((_, response) => {
      const write = () => {
        while (!response.destroyed && response.write("x".repeat(1000))) {
          written += 1000
        }
        if (!response.destroyed) {
          response.once("drain", write)
        }
      }
      response.writeHead(500)
      write()
    })
    const answer = await send(request(url(server)))
    expect(answer).toEqual({ statusCode: 500, body: "x".repeat(1024), retryAfter: null })
    expect((await send(request(url(server), 5000, 64_000))).body).toBe("x".repeat(64_000))
    expect(written).toBeLessThan(50_000_000)
  })

  it("can cut a letter in half, or send what a database can't keep", async () => {
    const server = await serve((_, response) => void response.end(`\0${"x".repeat(1022)}é`))
    expect((await send(request(url(server)))).body).toBe("x".repeat(1022))
  })

  it("can break off", async () => {
    const early = await serve((incoming) => void incoming.socket.destroy())
    expect(await codeOf(send(request(url(early))))).toBe("UNREACHABLE")
    const late = await serve((incoming, response) => {
      response.writeHead(200, { "Content-Length": "100" }).write("half")
      setTimeout(() => incoming.socket.destroy(), 20)
    })
    expect(await codeOf(send(request(url(late))))).toBe("UNREACHABLE")
  })

  it("can be nowhere", async () => {
    const server = await serve(() => undefined)
    const { port } = server
    servers.splice(0).forEach((open) => void open.close())
    await vi.waitFor(async () => expect(await codeOf(send(request(`http://127.0.0.1:${port}/`)))).toBe("UNREACHABLE"))
    const nowhere = async () => {
      throw new Error("getaddrinfo ENOTFOUND")
    }
    expect(await codeOf(createNodeSend({ allowLocal: false, lookup: nowhere })(request("https://example.com/")))).toBe(
      "UNREACHABLE"
    )
    expect(await codeOf(createNodeSend({ allowLocal: false, lookup: found() })(request("https://example.com/")))).toBe(
      "UNREACHABLE"
    )
  })
})
