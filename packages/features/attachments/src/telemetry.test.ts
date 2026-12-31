import { recordTelemetry } from "@better-apps/testing/telemetry"
import { describe, expect, it } from "vite-plus/test"
import { acmePage, inv1, setup } from "../test/app.js"
import type { AttachmentsOptions } from "./index.js"

function open(extra: Partial<AttachmentsOptions> = {}, signedUploads = false) {
  const { telemetry, spans } = recordTelemetry()
  const t = setup(extra, { signedUploads, telemetry })
  /** What was asked of services outside the app since the last time. */
  const outside = () => {
    const found = spans.filter(({ name }) => /^attachments\.(?:storage\.|preview$)/.test(name))
    spans.length = 0
    return found.map(({ name, attributes: { "better_apps.feature": feature, ...attributes }, isFailed }) => {
      expect(feature).toBe("attachments")
      return { name: name.replace("attachments.", ""), attributes, isFailed }
    })
  }
  return { t, spans, outside }
}

const went = (name: string) => ({ name, attributes: {}, isFailed: false })

describe("each request to storage", () => {
  it("is recorded once, from the upload until the file is deleted", async () => {
    const { t, outside } = open()
    const { file } = await t.upload("ada", inv1)
    expect(outside()).toEqual([went("storage.put"), went("storage.head")])

    const path = `/api/apps/attachments/files/${file.id}/content`
    expect(await (await t.request(path, {}, "ada")).text()).toBe("hello")
    expect(outside()).toEqual([went("storage.get")])

    await t.request(path, { method: "HEAD" }, "ada")
    expect(outside()).toEqual([went("storage.head")])

    await t.api.removeSubject(inv1)
    expect(outside()).toEqual([went("storage.delete")])
  })

  it("is recorded when storage signs uploads", async () => {
    const { t, outside } = open({}, true)
    await t.upload("ada", inv1)
    expect(outside()).toEqual([went("storage.createUploadUrl"), went("storage.head")])
  })

  it("has failed when storage did, without its message", async () => {
    const { t, spans, outside } = open()
    const { file } = await t.upload("ada", inv1)
    outside()
    t.storage.get = async () => {
      throw new TypeError(`Can't read ${file.name}`)
    }
    const response = await t.request(`/api/apps/attachments/files/${file.id}/content`, {}, "ada")
    expect(response.status).toBe(500)
    expect(JSON.stringify(spans)).not.toContain(file.name)
    expect(outside()).toEqual([{ name: "storage.get", attributes: { "error.type": "TypeError" }, isFailed: true }])
  })

  it("never says which file it was, or whose", async () => {
    const { t, spans } = open()
    const { file } = await t.upload("ada", inv1, { name: "salaries.txt", bytes: "a secret sum" })
    await t.request(`/api/apps/attachments/files/${file.id}/content`, {}, "ada")
    const everything = JSON.stringify(spans)
    expect(everything).toContain("attachments.storage.get")
    for (const secret of [file.id, "salaries", "secret sum", "inv-1", "acme", "ada", "Lovelace"]) {
      expect(everything).not.toContain(secret)
    }
  })
})

describe("each preview", () => {
  const image = { name: "photo.png", contentType: "image/png", bytes: "pixels" }

  it.each([
    { status: 200, attributes: {}, isFailed: false },
    { status: 502, attributes: { "error.type": "502" }, isFailed: true }
  ])("is recorded with its status $status", async ({ status, attributes, isFailed }) => {
    const { t, outside } = open({ previews: { transform: () => new Response("preview", { status }) } })
    const { file } = await t.upload("ada", acmePage, image)
    outside()
    const response = await t.request(`/api/apps/attachments/files/${file.id}/content?width=200`, {}, "ada")
    expect(response.status).toBe(status)
    expect(outside()).toEqual([
      went("storage.get"),
      { name: "preview", attributes: { "http.response.status_code": status, ...attributes }, isFailed }
    ])
  })
})
