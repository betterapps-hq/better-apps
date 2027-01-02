import { once } from "node:events"
import { createServer, connect, type AddressInfo } from "node:net"
import * as tls from "node:tls"
import { expect, it } from "vite-plus/test"
import { peerNetwork, privateAddress } from "./peers.js"

it("encrypts private traffic and rejects plaintext before it reaches the room listener", async () => {
  const local = "127.0.0.1"
  const received: string[] = []
  const rooms = createServer((socket) =>
    socket.once("data", (data) => {
      received.push(data.toString())
      socket.end("joined")
    })
  )
  rooms.listen(0, local)
  await once(rooms, "listening")
  const tunnel = await peerNetwork(local, Buffer.alloc(32, 42), (rooms.address() as AddressInfo).port, 0)
  try {
    const impostor = tls.connect({
      host: local,
      port: Number(tunnel.env.COLLAB_PEER.split(":")[1]),
      maxVersion: "TLSv1.2",
      ciphers: "DHE-PSK-AES256-GCM-SHA384",
      pskCallback: () => ({ identity: "better-apps-collaboration", psk: Buffer.alloc(32, 17) })
    })
    const handshake = await Promise.race([
      once(impostor, "error").then(() => "rejected"),
      once(impostor, "secureConnect").then(
        () => "accepted",
        () => "rejected"
      )
    ])
    impostor.destroy()
    expect(handshake).toBe("rejected")
    const direct = connect(Number(tunnel.env.COLLAB_PEER.split(":")[1]), local)
    direct.write("invalid handshake")
    await once(direct, "close")
    const socket = connect(Number(tunnel.env.COLLAB_PEER_DIALER.split(":")[1]), local)
    socket.write(Buffer.from([127, 0, 0, 1]))
    socket.write("authenticated")
    const [reply] = await once(socket, "data")
    expect(String(reply)).toBe("joined")
    expect(received).toEqual(["authenticated"])
    socket.destroy()
  } finally {
    tunnel.close()
    rooms.close()
  }
})

it("rejects a second listener on a busy peer port and leaves the first running", async () => {
  const local = "127.0.0.1"
  const key = Buffer.alloc(32, 42)
  const owner = await peerNetwork(local, key, 8094, 0)
  const port = Number(owner.env.COLLAB_PEER.split(":")[1])
  try {
    await expect(peerNetwork(local, key, 8094, port)).rejects.toMatchObject({ code: "EADDRINUSE" })
    const probe = connect(port, local)
    await once(probe, "connect")
    probe.destroy()
  } finally {
    owner.close()
  }
})

it("advertises the task address even when Fargate lists the link-local adapter first", () => {
  function ipv4(address: string) {
    return {
      address,
      family: "IPv4" as const,
      internal: false,
      mac: "00:00:00:00:00:00",
      netmask: "255.255.255.0",
      cidr: address + "/24"
    }
  }
  const eth0 = [ipv4("169.254.172.2")]
  expect(privateAddress({ eth0, eth1: [ipv4("10.40.0.25")] })).toBe("10.40.0.25")
  expect(() => privateAddress({ eth0 })).toThrow("private address")
})
