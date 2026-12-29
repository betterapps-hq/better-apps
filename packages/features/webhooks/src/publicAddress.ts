/** Node's own check of address ranges, which webhooks gets from Node so that nothing here imports it. */
type Net = Pick<typeof import("node:net"), "BlockList" | "isIP">

// Everything that isn't the public internet: https://www.iana.org/assignments/iana-ipv4-special-registry
const privateRanges4 = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  // Where Azure answers its own machines. It isn't in the registry.
  ["168.63.129.16", 32],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4]
] as const

// Only 2000::/3 is public, without what carries an IPv4 address in it, is for documentation or has a use of its own:
// https://www.iana.org/assignments/iana-ipv6-special-registry
const privateRanges6 = [
  ["::", 3],
  ["4000::", 2],
  ["8000::", 1],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20]
] as const

/** Returns what tells whether an address is on the public internet. A text that isn't an address never is. */
export function createPublicAddressCheck({ BlockList, isIP }: Net): (address: string) => boolean {
  // One list for each family, since Node also checks an IPv4 address against IPv6 ranges, as if it were mapped.
  const private4 = new BlockList()
  const private6 = new BlockList()
  privateRanges4.forEach(([start, bits]) => private4.addSubnet(start, bits, "ipv4"))
  privateRanges6.forEach(([start, bits]) => private6.addSubnet(start, bits, "ipv6"))
  return (address) => {
    switch (isIP(address)) {
      case 4:
        return !private4.check(address, "ipv4")
      case 6:
        // One with a zone, such as fe80::1%eth0, is only about this computer's own network.
        return !address.includes("%") && !private6.check(address, "ipv6")
      default:
        return false
    }
  }
}
