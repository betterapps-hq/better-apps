import { describe, expect, it, vi } from "vite-plus/test"
import { setup, stopTheClock, travel } from "../test/app.js"
import {
  fromGithub,
  fromShopify,
  fromStandard,
  fromStripe,
  githubSecret,
  shopifySecret,
  standardSecret,
  stripeEvent,
  stripeSecret
} from "../test/senders.js"
import {
  defineSource,
  github,
  isRecent,
  isSigned,
  readJson,
  shopify,
  SourceError,
  standardWebhooks,
  stripe
} from "./sources.js"

stopTheClock()

const handle = () => undefined
const everyKind = () =>
  setup({
    sources: {
      stripe: stripe({ secret: ["whsec_newer", stripeSecret], handle }),
      github: github({ secret: githubSecret, handle }),
      shopify: shopify({ secret: shopifySecret, handle }),
      clerk: standardWebhooks({ secret: standardSecret, handle })
    }
  })

const refusal = async (answer: Promise<Response>) => {
  const response = await answer
  const { error } = (await response.json()) as { error: { code: string; message: string } }
  return [response.status, error.code, error.message]
}

describe("what the kinds of source check", () => {
  it("takes the signatures that GitHub and Standard Webhooks have in their own documentation", async () => {
    expect(
      await isSigned({
        secrets: ["It's a Secret to Everybody"],
        content: ["Hello, World!"],
        signature: "757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17",
        encoding: "hex"
      })
    ).toBe(true)
    expect(
      await isSigned({
        secrets: ["one", new Uint8Array(Buffer.from("MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", "base64")), "another"],
        content: ["msg_p5jXN8AQM9LWM0D4loKWxJek", ".", "1614265330", ".", '{"test": 2432232314}'],
        signature: ["AAAA", "g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=", "BBBB"],
        encoding: "base64"
      })
    ).toBe(true)
  })

  it("finds each sender's own id and type", async () => {
    const t = everyKind()
    expect((await t.post("stripe", fromStripe())).status).toBe(200)
    expect((await t.post("github", fromGithub())).status).toBe(200)
    expect((await t.post("github", fromGithub({ id: "2", event: "push", body: '{"ref":"main"}' }))).status).toBe(200)
    expect((await t.post("shopify", fromShopify())).status).toBe(200)
    expect((await t.post("clerk", fromStandard())).status).toBe(200)
    expect((await t.post("clerk", fromStandard({ id: "msg_2", prefix: "svix" }))).status).toBe(200)
    await t.settle()

    const found = (await t.receivedRows()).map(({ source, externalId, type, headers, status }) => ({
      about: `${source} ${externalId} ${type}`,
      headers,
      status
    }))
    const handled = { headers: {}, status: "handled" }
    expect(found).toHaveLength(6)
    expect(found).toEqual(
      expect.arrayContaining([
        { about: "stripe evt_1 invoice.paid", ...handled },
        { about: "github 72d3162e issues.opened", ...handled },
        { about: "github 2 push", ...handled },
        // The others can hold secrets, so only the name of the shop is kept.
        {
          about: "shopify b54557e4 orders/create",
          headers: { "x-shopify-shop-domain": "acme.myshopify.com" },
          status: "handled"
        },
        { about: "clerk msg_1 user.created", ...handled },
        { about: "clerk msg_2 user.created", ...handled }
      ])
    )
  })

  it("refuses what isn't signed with the secret, and keeps none of it", async () => {
    const t = everyKind()
    const unsigned = [401, "MISSING_HEADERS", "This request has no signature."]
    const wrong = [401, "WRONG_SIGNATURE", "The signature doesn't match the secret."]
    for (const [source, sent] of [
      ["stripe", fromStripe({ secret: "whsec_other" })],
      ["github", fromGithub({ secret: "other" })],
      ["shopify", fromShopify({ secret: "other" })],
      ["clerk", fromStandard({ secret: `whsec_${Buffer.alloc(24, 1).toString("base64")}` })]
    ] as const) {
      expect(await refusal(t.post(source, sent))).toEqual(wrong)
      expect(await refusal(t.post(source, { ...sent, headers: {} }))).toEqual(unsigned)
    }
    // Signed by the right sender, and changed on its way.
    expect(await refusal(t.post("stripe", { ...fromStripe(), body: stripeEvent("evt_2") }))).toEqual(wrong)
    // Headers that only look like a signature.
    for (const header of ["t=1767513600", "v1=00", "sha256", "t=,v1="]) {
      expect(await refusal(t.post("stripe", { body: "{}", headers: { "stripe-signature": header } }))).toEqual(
        header.startsWith("t=1") ? [401, "TOO_OLD", "This request was signed more than 5 minutes ago."] : unsigned
      )
    }
    for (const header of ["sha256=", "sha256=xyz", "sha1=00", "nonsense"]) {
      expect(await refusal(t.post("github", { body: "{}", headers: { "x-hub-signature-256": header } }))).toEqual(wrong)
    }
    expect(await t.receivedRows()).toEqual([])
    // A stranger can send as many of these as they like, so the app's own error report doesn't fill up.
    expect(t.errors).toEqual([])
  })

  it("refuses a request from more than 5 minutes ago, where the sender signs the time", async () => {
    const t = everyKind()
    const tooOld = [401, "TOO_OLD", "This request was signed more than 5 minutes ago."]
    for (const at of [Date.now() - 301_000, Date.now() + 301_000]) {
      expect(await refusal(t.post("stripe", fromStripe({ at })))).toEqual(tooOld)
      expect(await refusal(t.post("clerk", fromStandard({ at })))).toEqual(tooOld)
    }
    expect((await t.post("stripe", fromStripe({ at: Date.now() - 299_000 }))).status).toBe(200)
    expect(isRecent({ seconds: "", now: new Date() })).toBe(false)
    expect(isRecent({ seconds: "yesterday", now: new Date() })).toBe(false)
  })

  it("refuses a signed body that isn't an object, or has no id or type that fits", async () => {
    const t = everyKind()
    const invalid = [400, "INVALID_BODY", "The body must be a JSON object with an id and a type."]
    for (const body of [
      "hello",
      "",
      "[]",
      "null",
      '"text"',
      "{}",
      '{"id":"evt_1"}',
      '{"id":"","type":"a"}',
      '{"id":{},"type":"a"}',
      `{"id":"${"x".repeat(256)}","type":"a"}`,
      '{"id":"\\u0000","type":"a"}'
    ]) {
      expect(await refusal(t.post("stripe", fromStripe({ body })))).toEqual(invalid)
    }
    // Bytes that aren't text at all.
    const { headers } = fromStripe({ body: "" })
    expect((await t.post("stripe", { body: new Uint8Array([0xff, 0xfe]), headers })).status).toBe(401)
    expect(() => readJson(new Uint8Array([0x22, 0xff, 0x22]))).toThrow(SourceError)
    expect(await t.receivedRows()).toEqual([])
  })

  it("takes GitHub's form too, and lets only the signed body say that it's one", async () => {
    const t = everyKind()
    const body = `payload=${encodeURIComponent('{"action":"opened","title":"Größe & más"}')}`
    const sent = fromGithub({ body })
    await t.post("github", {
      ...sent,
      headers: { ...sent.headers, "content-type": "application/x-www-form-urlencoded" }
    })
    // Rows from the same moment come back in any order.
    travel(1)
    const plain = fromGithub({ id: "2" })
    await t.post("github", {
      ...plain,
      headers: { ...plain.headers, "content-type": "application/x-www-form-urlencoded" }
    })
    await t.settle()
    expect((await t.receivedRows()).map(({ type, payload }) => [type, payload])).toEqual([
      ["issues.opened", { action: "opened", title: "Größe & más" }],
      ["issues.opened", { action: "opened", issue: { number: 1 } }]
    ])
    expect((await refusal(t.post("github", fromGithub({ id: "3", body: "payload=nonsense" }))))[1]).toBe("INVALID_BODY")
  })

  it("hashes a body once, however many signatures a stranger puts in a header", async () => {
    const t = everyKind()
    const hashing = vi.spyOn(crypto.subtle, "sign")
    const time = String(Date.now() / 1000)
    const many = Array.from({ length: 3000 }, () => `v1=${"0".repeat(64)}`).join(",")
    const headers = { "stripe-signature": `t=${time},${many}` }
    expect((await t.post("stripe", { body: "x".repeat(100_000), headers })).status).toBe(401)
    // Once for each of its two secrets.
    expect(hashing).toHaveBeenCalledTimes(2)
  })

  it("doesn't start with a secret that anybody could guess", () => {
    const missing = undefined as unknown as string
    expect(() => stripe({ secret: missing, handle })).toThrow("The stripe source has an empty secret")
    expect(() => stripe({ secret: "", handle })).toThrow("The stripe source has an empty secret")
    expect(() => github({ secret: ["fine", ""], handle })).toThrow("The github source has an empty secret")
    expect(() => github({ secret: [] as unknown as [string], handle })).toThrow("The github source has an empty secret")
    expect(() => standardWebhooks({ secret: "not base64!", handle })).toThrow("that standardWebhooks can't have made")
    expect(() => standardWebhooks({ secret: "whsec_c2hvcnQ=", handle })).toThrow(
      "that standardWebhooks can't have made"
    )
  })
})

describe("a kind of source that an app makes", () => {
  const acmePay = defineSource("acmePay", async ({ headers, body, secrets, now }) => {
    const seconds = headers.get("x-acme-time") ?? ""
    if (!isRecent({ seconds, now })) {
      throw new SourceError("TOO_OLD")
    }
    const signature = headers.get("x-acme-signature") ?? ""
    if (!(await isSigned({ secrets, content: [seconds, ".", body], signature, encoding: "hex" }))) {
      throw new SourceError("WRONG_SIGNATURE")
    }
    const payload = readJson(body)
    return { id: payload.eventId, type: payload.event, payload }
  })

  it("works like the others", async () => {
    const t = setup({ sources: { pay: acmePay({ secret: "acme", handle }) } })
    const { body, headers } = fromStripe({ secret: "acme", body: '{"eventId":7,"event":"paid"}' })
    const [time = "", signature = ""] = headers["stripe-signature"]!.split(",").map((part) => part.split("=")[1])
    const sent = { body, headers: { "x-acme-time": time, "x-acme-signature": signature } }
    expect((await t.post("pay", sent)).status).toBe(200)
    expect((await t.post("pay", { ...sent, headers: {} })).status).toBe(401)
    await t.settle()
    expect(await t.receivedRows()).toEqual([expect.objectContaining({ externalId: "7", type: "paid" })])
  })

  it("can answer something else first, and read its body in its own way", async () => {
    const slack = defineSource("slack", ({ body }) => {
      const payload = JSON.parse(new TextDecoder().decode(body)) as { challenge?: string }
      return payload.challenge ? new Response(payload.challenge) : { id: 1, type: "message", payload }
    })
    const t = setup({ sources: { slack: slack({ secret: "s", handle }) } })
    const answer = await t.post("slack", { body: '{"challenge":"abc"}', headers: {} })
    expect([answer.status, await answer.text()]).toEqual([200, "abc"])
    expect((await refusal(t.post("slack", { body: "not JSON", headers: {} })))[1]).toBe("INVALID_BODY")
    expect(await t.receivedRows()).toEqual([])
  })

  it("answers 500 when it has a mistake of its own, and the app hears of it", async () => {
    const broken = defineSource("broken", () => {
      throw new Error("No such header")
    })
    const t = setup({ sources: { broken: broken({ secret: "s", handle }) } })
    expect((await t.post("broken", { body: "{}", headers: {} })).status).toBe(500)
    expect(t.errors).toEqual([new Error("No such header")])
  })

  it("never counts an empty secret", async () => {
    const check = isSigned({ secrets: [""], content: ["x"], signature: "00", encoding: "hex" })
    await expect(check).rejects.toThrow("One of these secrets is empty")
  })
})
