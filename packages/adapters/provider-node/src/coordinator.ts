import { randomUUID } from "node:crypto"
import { setTimeout as pause } from "node:timers/promises"
import { createClient, createCluster } from "redis"
import type { RoomTransaction } from "./rooms.js"

// Both keys have the same cluster hash tag. An expired lease must never overwrite another writer's snapshot.
const commit =
  "if redis.call('get',KEYS[1])==ARGV[1] then redis.call('set',KEYS[2],ARGV[2],'EX',180); return 1 end return 0"
const release = "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) end return 0"

export function coordinate(host: string, password: string, username?: string): RoomTransaction {
  const client = username
    ? createCluster({
        rootNodes: [{ url: `rediss://${host}:6379` }],
        defaults: { username, password, socket: { tls: true, connectTimeout: 5000 }, disableOfflineQueue: true }
      })
    : createClient({
        socket: { host, port: 10000, tls: true, connectTimeout: 5000, reconnectStrategy: false },
        password,
        disableOfflineQueue: true
      })
  client.on("error", () => console.error("The room cache is unavailable."))
  let connecting: Promise<unknown> | undefined
  return async (key, change, deliver) => {
    if (!client.isOpen) {
      connecting = client.connect()
    }
    await connecting
    const lock = `presence:{${key}}:lock`
    const data = `presence:{${key}}:data`
    const owner = randomUUID()
    const deadline = Date.now() + 4000
    while (!(await client.set(lock, owner, { NX: true, expiration: { type: "PX", value: 10000 } }))) {
      if (Date.now() > deadline) {
        throw new Error("Presence is busy. Try joining again.")
      }
      await pause(15)
    }
    try {
      const raw = await client.get(data)
      const snapshot = raw ? JSON.parse(raw) : { entries: [], sockets: [] }
      const answer = change(snapshot)
      const saved = await client.eval(commit, { keys: [lock, data], arguments: [owner, JSON.stringify(snapshot)] })
      if (saved !== 1) {
        throw new Error("The presence room changed. Reconnect to refresh it.")
      }
      await deliver(answer)
      return answer
    } finally {
      await client.eval(release, { keys: [lock], arguments: [owner] })
    }
  }
}
