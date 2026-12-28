const table = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte
  for (let bit = 0; bit < 8; bit += 1) {
    // oxlint-disable-next-line no-bitwise -- A checksum is made of bits.
    value = value & 1 ? 0xed_b8_83_20 ^ (value >>> 1) : value >>> 1
  }
  return value
})

/** Node's checksum for zip files, which browsers don't have. */
export function crc32(bytes: Uint8Array, before = 0): number {
  // oxlint-disable-next-line no-bitwise -- A checksum is made of bits.
  let value = ~before
  for (const byte of bytes) {
    // oxlint-disable-next-line no-bitwise -- A checksum is made of bits.
    value = table[(value ^ byte) & 0xff]! ^ (value >>> 8)
  }
  // oxlint-disable-next-line no-bitwise -- A checksum is made of bits.
  return ~value >>> 0
}
