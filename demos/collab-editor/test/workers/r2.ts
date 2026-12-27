// An R2 bucket in memory.
import type { R2BucketLike, R2ObjectLike } from "@better-apps/storage-r2"

export function createBucket(): R2BucketLike & { keys(): string[] } {
  const files = new Map<string, { object: R2ObjectLike; bytes: Uint8Array<ArrayBuffer> }>()
  return {
    async put(key, value, options) {
      const bytes = new Uint8Array(await new Response(value as BodyInit).arrayBuffer())
      const object: R2ObjectLike = {
        key,
        size: bytes.length,
        etag: `etag-${key}`,
        uploaded: new Date(),
        httpMetadata: options?.httpMetadata
      }
      files.set(key, { object, bytes })
      return object
    },
    async get(key) {
      const file = files.get(key)
      return file ? { ...file.object, body: new Blob([file.bytes]).stream() } : null
    },
    head: async (key) => files.get(key)?.object ?? null,
    async delete(keys) {
      for (const key of [keys].flat()) {
        files.delete(key)
      }
    },
    keys: () => [...files.keys()]
  }
}
