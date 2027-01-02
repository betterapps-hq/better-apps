import { z } from "zod"
import type { DocumentRules } from "./operations.js"
import { limits, schemaBytes, signals, type RoomRules, type RecordKey, type Schema, type Ticket } from "./schema.js"
import { hex } from "./wire.js"

const guardType = z.object({ key: z.string(), generation: z.string(), epoch: z.number() })
export type Guard = z.infer<typeof guardType>
export type HostOptions = {
  origin: string
  secret: string
  deployment: string
  socketOrigin?: string
  /** Private transport for a bound room service. Never pass through an incoming request. */
  request?: (url: string, init: RequestInit) => Promise<Response>
  colors?: readonly string[]
}
export type Admission = {
  actor: string
  tab: string
  name?: string
  edit: boolean
  observer?: boolean
  hidden?: boolean
}
export type HostedRoom<S extends Schema = Schema> = Omit<RoomRules, "sharedFields"> & {
  sharedFields?: S
  document?: DocumentRules<S>
  /** Opt in only if every reader may see the user IDs of participating members. */
  shareUserIds?: boolean
  validateMetadata?: (ref: RecordKey, value: unknown) => boolean | Promise<boolean>
}
export type Host = {
  path(ref: RecordKey): Promise<string>
  guard(ref: RecordKey): Promise<Guard>
  issue<S extends Schema>(ref: RecordKey, guard: Guard, rules: HostedRoom<S>, who: Admission): Promise<Ticket>
  pendingFence(ref: RecordKey): Promise<{ guard: Guard; operation: string } | null>
  fence(ref: RecordKey): Promise<{ guard: Guard; operation: string }>
  finish(fence: { guard: Guard; operation: string }, deleteRecord?: boolean): Promise<void>
  validate(subjects: Readonly<Record<string, HostedRoom>>): WebSocket
}

function secure(origin: string) {
  const url = new URL(origin)
  if (
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) ||
    url.pathname !== "/" ||
    url.username ||
    url.password ||
    url.hash ||
    url.search
  ) {
    throw new Error("Use an HTTPS origin or local loopback.")
  }
  return url.origin
}
/** Trusted application binding. Keep the secret off the browser. */
export function roomHost(options: HostOptions): Host {
  const colors = [...(options.colors ?? [])]
  if (colors.some((c) => !/^(?:[a-zA-Z][\w-]{0,31}|#[a-fA-F0-9]{6})$/.test(c))) {
    throw new Error("Use a color token or a six-digit hex color.")
  }
  const base = secure(options.origin),
    socket = secure(options.socketOrigin ?? options.origin).replace(/^http/, "ws")
  if (!/^[\w-]{32,}$/.test(options.secret) || !options.deployment) {
    throw new Error("Invalid collaboration host configuration.")
  }
  const key = (r: RecordKey) => JSON.stringify([options.deployment, r.organizationId, r.subjectType, r.subjectId])
  async function address(key: string) {
    const id = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))
    return "/rooms/" + hex(new Uint8Array(id))
  }
  const call = async (
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    body?: object,
    tag?: string
  ): Promise<unknown> => {
    const response = await (options.request ?? fetch)(base + path, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        authorization: "Bearer " + options.secret,
        ...(body ? { "content-type": "application/json" } : {}),
        ...(tag ? { "if-match": '"' + tag + '"' } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    })
    if (!response.ok) {
      throw new Error("The room request failed (" + response.status + ").")
    }
    return response.status === 204 ? undefined : response.json()
  }
  const guard = async (ref: RecordKey) => {
    const k = key(ref)
    return guardType.parse(await call("PUT", await address(k), { key: k }))
  }
  return {
    guard,
    path: async (ref: RecordKey) => address(key(ref)),
    async pendingFence(ref) {
      const { guard, fence } = z
        .object({ guard: guardType, fence: z.string().nullable() })
        .parse(await call("GET", await address(key(ref))))
      return fence ? { guard, operation: fence } : null
    },
    async issue<S extends Schema>(ref: RecordKey, checked: Guard, rules: HostedRoom<S>, who: Admission) {
      if (checked.key !== key(ref)) {
        throw new Error("The subject changed during admission.")
      }
      const fields = rules.sharedFields
      const seed =
        fields && (rules.document?.initialize || rules.document?.seed)
          ? (await import("./operations.js")).initial(ref, fields, rules.document)
          : new Uint8Array()
      const identity = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(options.secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
      )
      const sign = (parts: readonly (string | null)[]) =>
        crypto.subtle.sign("HMAC", identity, new TextEncoder().encode(JSON.stringify(parts)))
      const signature = await sign([checked.generation, who.actor])
      // Share a palette choice across a tenant's rooms without sharing a stable participant ID.
      const color =
        colors.length && rules.presence && !who.hidden
          ? colors[
              new DataView(await sign(["color", options.deployment, ref.organizationId, who.actor])).getUint32(0) %
                colors.length
            ]
          : undefined
      const grant = {
        guard: checked,
        actor: who.actor,
        person:
          rules.shareUserIds && !who.hidden && who.actor.startsWith("user:")
            ? who.actor.slice(5)
            : hex(new Uint8Array(signature).subarray(0, 16)),
        name: who.hidden ? "" : (who.name ?? ""),
        color,
        tab: who.tab,
        edit: !!fields && who.edit && !who.hidden,
        presence: signals(rules),
        limits: limits(rules),
        observer: !!(who.observer || who.hidden),
        hidden: !!who.hidden,
        ttl: 900000,
        schema: fields ? [...schemaBytes(fields)] : [],
        seed: [...seed],
        validate: !!rules.document?.validate,
        validateMetadata: !!rules.validateMetadata
      }
      const path = await address(checked.key)
      const { ticket } = z.object({ ticket: z.string() }).parse(await call("POST", path + "/tickets", grant))
      return { url: socket + path + "/connections", ticket }
    },
    async fence(ref) {
      const pending = { guard: await guard(ref), operation: crypto.randomUUID() }
      await call("PUT", (await address(pending.guard.key)) + "/fence", pending)
      return pending
    },
    async finish(pending, deleteRecord = false) {
      await call(
        "DELETE",
        (await address(pending.guard.key)) + (deleteRecord ? "" : "/fence"),
        undefined,
        pending.operation
      )
    },
    validate(subjects) {
      const ws = new WebSocket(base.replace(/^http/, "ws") + "/validation-streams", [
        "better-apps-policy",
        "policy." + options.secret
      ])
      ws.binaryType = "arraybuffer"
      ws.onmessage = async (event) => {
        try {
          const data = new Uint8Array(event.data)
          const size = new DataView(data.buffer).getUint32(0, true)
          const [deployment, organizationId, subjectType, subjectId] = z
            .tuple([z.string(), z.string().nullable(), z.string(), z.string()])
            .parse(JSON.parse(new TextDecoder().decode(data.subarray(4, size + 4))))
          const rules =
            deployment === options.deployment && Object.hasOwn(subjects, subjectType)
              ? subjects[subjectType]
              : undefined
          const ref = { subjectId, subjectType, organizationId }
          const payload = data.slice(5 + size)
          const metadata = data[4 + size]
          let ok = false
          if (rules && metadata === 1) {
            ok = !!(await rules.validateMetadata?.(ref, JSON.parse(new TextDecoder().decode(payload))))
          } else if (rules && metadata === 0) {
            ok = !!(await rules.document?.validate?.(ref, payload))
          }
          ws.send(ok ? "allow" : "deny")
        } catch {
          ws.close()
        }
      }
      return ws
    }
  }
}
