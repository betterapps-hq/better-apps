// Makes a certificate for a hostname, so no key has to be in the repository and none runs out.
import { generateKeyPairSync, randomBytes, sign } from "node:crypto"

/** How ASN.1 writes a length: one byte, or how many bytes it takes and then those. */
function encodeLength(length: number): number[] {
  if (length < 128) {
    return [length]
  }
  return length < 256 ? [0x81, length] : [0x82, Math.floor(length / 256), length % 256]
}

/** A value of ASN.1, which certificates are written in: its kind, its length and its content. */
function encode(kind: number, ...parts: readonly Uint8Array[]): Buffer {
  const content = Buffer.concat(parts)
  return Buffer.concat([Buffer.from([kind, ...encodeLength(content.length)]), content])
}

const list = (...parts: readonly Uint8Array[]) => encode(0x30, ...parts)
const text = (kind: number, value: string) => encode(kind, Buffer.from(value))
const time = (date: Date) => text(0x17, `${date.toISOString().replace(/[-:T]/g, "").slice(2, 14)}Z`)

const signedWithSha256 = list(Buffer.from("06082a8648ce3d040302", "hex"))
const commonName = Buffer.from("0603550403", "hex")
const alternativeName = Buffer.from("0603551d11", "hex")
const version3 = Buffer.from("a003020102", "hex")

export function createCertificate(hostname: string): { key: string; cert: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" })
  const name = list(encode(0x31, list(commonName, text(0x0c, hostname))))
  const day = 24 * 60 * 60 * 1000
  const content = list(
    version3,
    encode(0x02, Buffer.from([1]), randomBytes(8)),
    signedWithSha256,
    name,
    list(time(new Date(Date.now() - day)), time(new Date(Date.now() + day))),
    name,
    publicKey.export({ type: "spki", format: "der" }),
    encode(0xa3, list(list(alternativeName, encode(0x04, list(text(0x82, hostname))))))
  )
  const signature = encode(0x03, Buffer.from([0]), sign("sha256", content, privateKey))
  const certificate = list(content, signedWithSha256, signature).toString("base64")
  return {
    key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    cert: `-----BEGIN CERTIFICATE-----\n${certificate.match(/.{1,64}/g)!.join("\n")}\n-----END CERTIFICATE-----\n`
  }
}
