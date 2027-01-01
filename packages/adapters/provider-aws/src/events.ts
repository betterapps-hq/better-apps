import { Sha256 } from "@aws-crypto/sha256-js"
import { defaultProvider } from "@aws-sdk/credential-provider-node"
import { SignatureV4 } from "@smithy/signature-v4"

// AppSync limits each channel segment to 50 characters. Keep the full 64-digit connection ID.
function presenceChannel(id: string) {
  return `/presence/${id.slice(0, 32)}/${id.slice(32)}`
}

/** Only the signed connect and exact channel subscription headers leave the server. */
export function events(region: string, host: string, realtime: string, credentials = defaultProvider()) {
  const signer = new SignatureV4({ region, service: "appsync", sha256: Sha256, credentials, applyChecksum: false })
  async function sign(body: string) {
    const request = await signer.sign({
      method: "POST",
      hostname: host,
      protocol: "https:",
      path: "/event",
      body,
      headers: {
        host,
        accept: "application/json, text/javascript",
        "content-encoding": "amz-1.0",
        "content-type": "application/json; charset=UTF-8"
      }
    })
    return request.headers
  }
  return {
    async grant(id: string) {
      const channel = presenceChannel(id)
      return {
        url: "wss://" + realtime + "/event/realtime",
        channel,
        connect: await sign("{}"),
        subscribe: await sign(JSON.stringify({ channel }))
      }
    },
    async publish(id: string, message?: string) {
      const body = JSON.stringify({
        channel: presenceChannel(id),
        events: [JSON.stringify(message === undefined ? { close: true } : { message })]
      })
      const response = await fetch("https://" + host + "/event", {
        method: "POST",
        headers: await sign(body),
        body,
        redirect: "error",
        signal: AbortSignal.timeout(5000)
      })
      if (!response.ok) {
        throw new Error("AppSync rejected the presence update.")
      }
      const result = (await response.json()) as { failed?: unknown[]; successful?: unknown[] }
      if (result.failed?.length || result.successful?.length !== 1) {
        throw new Error("AppSync could not deliver the presence update.")
      }
    }
  }
}
