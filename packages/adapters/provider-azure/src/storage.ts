import type { StorageAdapter, StoredObject } from "@better-apps/attachments"

function metadata(key: string, response: Response): StoredObject {
  const headers = response.headers
  return {
    key,
    size: Number(headers.get("content-range")?.split("/")[1] ?? headers.get("content-length")),
    contentType: headers.get("content-type"),
    etag: headers.get("etag")!.replace(/^"|"$/g, ""),
    uploadedAt: new Date(headers.get("last-modified")!)
  }
}

function check(response: Response) {
  if (!response.ok) {
    throw new Error(`Azure Blob Storage returned HTTP ${response.status}.`)
  }
}

/** Block blobs accept a single streamed PUT. Keep uploads on the server so their size and type are enforced. */
export function blobStorage(
  account: string,
  container: string,
  token: () => Promise<string>,
  request: typeof fetch = fetch
): StorageAdapter {
  if (!/^[a-z0-9]{3,24}$/.test(account) || !/^(?=.{3,63}$)[a-z0-9]+(?:-[a-z0-9]+)*$/.test(container)) {
    throw new Error("Invalid Azure Blob Storage account or container.")
  }
  async function send(
    key: string,
    method: string,
    headers: Record<string, string> = {},
    body?: ReadableStream<Uint8Array>
  ) {
    const parts = key.split("/")
    if (parts.some((part) => part === "." || part === ".." || part === "")) {
      throw new Error("Invalid blob key.")
    }
    const url = `https://${account}.blob.core.windows.net/${container}/${parts.map(encodeURIComponent).join("/")}`
    const init = {
      method,
      headers: {
        authorization: `Bearer ${await token()}`,
        "x-ms-version": "2023-11-03",
        "x-ms-date": new Date().toUTCString(),
        ...headers
      },
      body,
      duplex: "half" as const,
      redirect: "error" as const
    }
    return request(url, init)
  }
  async function head(key: string) {
    const response = await send(key, "HEAD")
    if (response.status === 404) {
      return null
    }
    check(response)
    return metadata(key, response)
  }
  return {
    id: "azure",
    head,
    async put(key, body, { size, contentType }) {
      const stream =
        body instanceof ReadableStream
          ? body
          : new Blob([typeof body === "string" ? body : new Uint8Array(body)]).stream()
      const response = await send(
        key,
        "PUT",
        { "content-type": contentType, "content-length": String(size), "x-ms-blob-type": "BlockBlob" },
        stream
      )
      check(response)
      return { ...metadata(key, response), size, contentType }
    },
    async get(key, { range, etagMatches } = {}) {
      const headers: Record<string, string> = {}
      if (etagMatches) {
        headers["if-match"] = `"${etagMatches}"`
      }
      if (range) {
        if ("suffix" in range) {
          const info = await head(key)
          if (!info || !info.size) {
            return info
          }
          headers.range = `bytes=${Math.max(0, info.size - range.suffix)}-`
          headers["if-match"] ??= `"${info.etag}"`
        } else {
          headers.range = `bytes=${range.offset}-${range.length === undefined ? "" : range.offset + range.length - 1}`
        }
      }
      const response = await send(key, "GET", headers)
      if (response.status === 404) {
        return null
      }
      if (response.status === 412) {
        return head(key)
      }
      check(response)
      const info = metadata(key, response)
      const match = /^bytes (\d+)-(\d+)\//.exec(response.headers.get("content-range") ?? "")
      if (range && !match) {
        throw new Error("Azure Blob Storage did not return the requested range.")
      }
      return {
        ...info,
        body: response.body!,
        range: match ? { offset: Number(match[1]), length: Number(match[2]) - Number(match[1]) + 1 } : undefined
      }
    },
    async delete(keys) {
      for (let i = 0; i < keys.length; i += 8) {
        await Promise.all(
          keys.slice(i, i + 8).map(async (key) => {
            const response = await send(key, "DELETE")
            if (response.status !== 404) {
              check(response)
            }
          })
        )
      }
    }
  }
}
