import { Readable } from "node:stream"
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type S3Client
} from "@aws-sdk/client-s3"
import type { StorageAdapter, StorageRange, StoredObject } from "@better-apps/attachments"

function details(
  key: string,
  response: { ETag?: string; ContentLength?: number; LastModified?: Date; ContentType?: string }
): StoredObject {
  if (!response.ETag || response.ContentLength === undefined || !response.LastModified) {
    throw new Error("S3 returned incomplete file metadata.")
  }
  return {
    key,
    size: response.ContentLength,
    contentType: response.ContentType ?? null,
    etag: response.ETag.replace(/^"|"$/g, ""),
    uploadedAt: response.LastModified
  }
}
function status(error: unknown) {
  if (error && typeof error === "object" && "$metadata" in error) {
    return (error.$metadata as { httpStatusCode?: number }).httpStatusCode
  }
}
function byteRange(range?: StorageRange) {
  if (!range) {
    return
  }
  if ("suffix" in range) {
    return "bytes=-" + range.suffix
  }
  return "bytes=" + range.offset + "-" + (range.length !== undefined ? range.offset + range.length - 1 : "")
}

export function s3Storage(client: S3Client, Bucket: string): StorageAdapter {
  async function head(Key: string) {
    try {
      return details(Key, await client.send(new HeadObjectCommand({ Bucket, Key })))
    } catch (error) {
      if (status(error) === 404) {
        return null
      }
      throw error
    }
  }
  return {
    id: "s3",
    head,
    async put(Key, body, { size, contentType }) {
      let Body: Readable | Uint8Array | string
      if (body instanceof ReadableStream) {
        Body = Readable.fromWeb(body)
      } else {
        Body = body instanceof ArrayBuffer ? new Uint8Array(body) : body
      }
      const result = await client.send(
        new PutObjectCommand({ Bucket, Key, Body, ContentType: contentType, ContentLength: size })
      )
      return details(Key, {
        ETag: result.ETag,
        ContentType: contentType,
        ContentLength: size,
        LastModified: new Date()
      })
    },
    async get(Key, options) {
      try {
        const result = await client.send(
          new GetObjectCommand({
            Bucket,
            Key,
            Range: byteRange(options?.range),
            IfMatch: options?.etagMatches === undefined ? undefined : '"' + options.etagMatches + '"'
          })
        )
        const range = result.ContentRange?.match(/^bytes (\d+)-(\d+)\/(\d+)$/)
        if (!result.Body || (options?.range && !range)) {
          throw new Error("S3 returned an incomplete file.")
        }
        const object = details(Key, result)
        const body = result.Body.transformToWebStream()
        if (!range) {
          return { ...object, body }
        }
        return { ...object, body, size: Number(range[3]), range: { offset: Number(range[1]), length: object.size } }
      } catch (error) {
        if (status(error) === 404) {
          return null
        }
        if (status(error) === 412) {
          return head(Key)
        }
        throw error
      }
    },
    async delete(keys) {
      for (let i = 0; i < keys.length; i += 1000) {
        const result = await client.send(
          new DeleteObjectsCommand({
            Bucket,
            Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true }
          })
        )
        if (result.Errors?.length) {
          throw new Error("S3 could not delete every requested attachment.")
        }
      }
    }
  }
}
