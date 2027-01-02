import { once } from "node:events"
import { connect, createServer, type Socket } from "node:net"
import { networkInterfaces } from "node:os"
import * as tls from "node:tls"

const local = "127.0.0.1"
// Allow only authenticated TLS with a deployment-specific key and ephemeral key exchange.
const options = {
  minVersion: "TLSv1.2",
  maxVersion: "TLSv1.2",
  ciphers: "DHE-PSK-AES256-GCM-SHA384"
} as const
const identity = "better-apps-collaboration"

export function privateAddress(interfaces = networkInterfaces()) {
  // Fargate can enumerate its link-local credentials interface before the task ENI.
  const address = Object.values(interfaces)
    .flat()
    .find((info) => info?.family === "IPv4" && !info.internal && !info.address.startsWith("169.254."))?.address
  if (!address) {
    throw new Error("Cannot find a private address for Collaboration.")
  }
  return address
}

function bridge(source: Socket, target: Socket) {
  source.on("error", () => target.destroy())
  target.on("error", () => source.destroy())
  source.once("close", () => target.destroy())
  target.once("close", () => source.destroy())
  source.pipe(target).pipe(source)
}

/** Rust's peer listener stays on loopback. Only fleet members can reach it through TLS. */
export async function peerNetwork(address: string, psk: Buffer, listener = 8094, port = 8092) {
  const incoming = tls.createServer(
    {
      ...options,
      dhparam: "auto",
      handshakeTimeout: 3000,
      pskCallback: (_, id) => (id === identity ? psk : null)
    },
    (socket) => bridge(socket, connect(listener, local))
  )
  // The local dialer sends the four IPv4 octets ahead of its one-use peer proof.
  const outgoing = createServer(async (socket) => {
    socket.setTimeout(3000, () => socket.destroy())
    socket.on("error", () => socket.destroy())
    try {
      let bytes: Buffer | null
      while (!(bytes = socket.read(4))) {
        await once(socket, "readable", { signal: AbortSignal.timeout(3000) })
        if (socket.destroyed || socket.readableEnded) {
          return
        }
      }
      socket.setTimeout(0)
      const remote = tls.connect({
        ...options,
        host: bytes.join("."),
        port: inbound.port,
        // This listener only accepts DHE-PSK. Node's default identity check requires a certificate.
        checkServerIdentity: (_, cert) =>
          Object.keys(cert).length ? new Error("Unexpected certificate on a PSK connection.") : undefined,
        pskCallback: () => ({ psk, identity })
      })
      bridge(socket, remote)
    } catch {
      socket.destroy()
    }
  })
  function bound(server: ReturnType<typeof createServer>) {
    const endpoint = server.address()
    if (!endpoint || typeof endpoint === "string") {
      throw new Error("Cannot start the Collaboration peer network.")
    }
    return endpoint
  }
  let inbound: ReturnType<typeof bound>
  try {
    incoming.listen(port, address)
    await once(incoming, "listening")
    inbound = bound(incoming)
    outgoing.listen(0, local)
    await once(outgoing, "listening")
    const endpoint = bound(outgoing)
    return {
      env: {
        COLLAB_PEER: address + ":" + inbound.port,
        COLLAB_PEER_LISTEN: local + ":" + listener,
        COLLAB_PEER_DIALER: local + ":" + endpoint.port
      },
      close
    }
  } catch (error) {
    close()
    throw error
  }
  function close() {
    incoming.close()
    outgoing.close()
  }
}
