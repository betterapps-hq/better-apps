// Makes requests on Node. A hostname can point anywhere, also to an address inside the app's own network, and to another
// one a second later. So this looks it up itself, right before it connects, and connects to the address it checked.
import type { LookupAddress } from "node:dns"
import type { LookupFunction } from "node:net"
import { readRetryAfter, readText } from "./answer.js"
import type { SendResult, SendWebhook } from "./options.js"
import { createPublicAddressCheck } from "./publicAddress.js"
import { SendError } from "./sendError.js"

/** Finds every address of a hostname. */
export type Lookup = (hostname: string) => Promise<LookupAddress[]>

export type NodeSendOptions = {
  allowLocal: boolean
  /** Node's own, unless a test has another. */
  lookup?: Lookup | undefined
  /** A certificate to trust besides Node's own, for tests. */
  ca?: string | undefined
}

/**
 * Node's modules. They're asked for when they're needed instead of imported, since an import in the package would keep it
 * from starting on Workers.
 */
const nodeModules = () => ({
  dns: process.getBuiltinModule("node:dns/promises"),
  http: process.getBuiltinModule("node:http"),
  https: process.getBuiltinModule("node:https"),
  net: process.getBuiltinModule("node:net")
})

export function createNodeSend({ allowLocal, lookup, ca }: NodeSendOptions): SendWebhook {
  const { dns, http, https, net } = nodeModules()
  const isPublic = createPublicAddressCheck(net)
  const canConnectTo = (address: string) => allowLocal || isPublic(address)
  const lookUp: Lookup = lookup ?? (async (hostname) => dns.lookup(hostname, { all: true }))

  /** Every address of a hostname, or an error when one of them isn't on the public internet. */
  async function findAddresses(hostname: string): Promise<[LookupAddress, ...LookupAddress[]]> {
    const [first, ...others] = await lookUp(hostname)
    if (!first) {
      throw new SendError("UNREACHABLE")
    }
    // One private address among public ones is enough to refuse, since nobody knows which one gets picked.
    if (![first, ...others].every(({ address }) => canConnectTo(address))) {
      throw new SendError("BLOCKED_ADDRESS")
    }
    return [first, ...others]
  }

  type LookupCallback = Parameters<LookupFunction>[2]

  async function answerLookup(hostname: string, wantsAll: boolean, callback: LookupCallback): Promise<void> {
    let found: Awaited<ReturnType<typeof findAddresses>>
    try {
      found = await findAddresses(hostname)
    } catch (error) {
      callback(error instanceof SendError ? error : new SendError("UNREACHABLE"), "")
      return
    }
    if (wantsAll) {
      callback(null, found)
    } else {
      callback(null, found[0].address, found[0].family)
    }
  }

  /** Node asks this for the addresses of a hostname right before it connects, and connects to one that it gets back. */
  const checkedLookup: LookupFunction = (hostname, { all = false }, callback) =>
    void answerLookup(hostname, all, callback)

  return async ({ url, headers, body, timeoutMs, maxAnswerBytes }) =>
    new Promise<SendResult>((resolve, reject) => {
      const target = new URL(url)
      const literal = target.hostname.replace(/^\[|\]$/g, "")
      // Node looks up nothing for an address that's written out, so it's checked here.
      if (net.isIP(literal) !== 0 && !canConnectTo(literal)) {
        reject(new SendError("BLOCKED_ADDRESS"))
        return
      }
      const request = (target.protocol === "http:" ? http : https).request(target, {
        method: "POST",
        headers,
        lookup: checkedLookup,
        agent: false,
        rejectUnauthorized: true,
        ...(ca !== undefined && { ca })
      })
      /** Ends it once, whatever happens to the connection after that. */
      const end = (settle: () => void) => {
        clearTimeout(timer)
        settle()
        request.destroy()
      }
      const fail = (error: unknown) =>
        end(() => reject(error instanceof SendError ? error : new SendError("UNREACHABLE")))
      // Covers the lookup, the connection and the whole answer, however slowly it comes.
      const timer = setTimeout(() => fail(new SendError("TIMEOUT")), timeoutMs)
      request.on("error", fail)
      request.on("close", () => fail(new SendError("UNREACHABLE")))
      request.on("response", (response) => {
        const parts: Uint8Array[] = []
        let size = 0
        const finish = () =>
          end(() =>
            resolve({
              statusCode: response.statusCode ?? 0,
              body: readText(new Uint8Array(Buffer.concat(parts)), maxAnswerBytes),
              retryAfter: readRetryAfter(response.headers["retry-after"])
            })
          )
        response.on("error", fail)
        response.on("end", finish)
        response.on("data", (part: Uint8Array) => {
          parts.push(part)
          size += part.length
          if (size >= maxAnswerBytes) {
            finish()
          }
        })
      })
      request.end(body)
    })
}
