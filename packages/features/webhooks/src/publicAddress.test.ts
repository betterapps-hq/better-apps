import * as net from "node:net"
import { describe, expect, it } from "vite-plus/test"
import { createPublicAddressCheck } from "./publicAddress.js"

const isPublic = createPublicAddressCheck(net)

describe("createPublicAddressCheck", () => {
  it.each([
    "1.1.1.1",
    "8.8.8.8",
    "9.255.255.255",
    "11.0.0.0",
    "100.63.255.255",
    "100.128.0.0",
    "126.255.255.255",
    "128.0.0.0",
    "169.253.255.255",
    "169.255.0.0",
    "172.15.255.255",
    "172.32.0.0",
    "192.167.255.255",
    "192.169.0.0",
    "198.17.255.255",
    "198.20.0.0",
    "223.255.255.255",
    "2606:4700:4700::1111",
    "2001:4860:4860::8888",
    "2a00:1450:4001:81b::200e"
  ])("knows that %s is public", (address) => {
    expect(isPublic(address)).toBe(true)
  })

  it.each([
    "0.0.0.0",
    "0.1.2.3",
    "10.0.0.1",
    "10.255.255.255",
    "100.64.0.1",
    "100.127.255.255",
    "127.0.0.1",
    "127.255.255.254",
    // Where clouds answer with a server's own credentials.
    "169.254.169.254",
    "169.254.170.2",
    "168.63.129.16",
    "100.100.100.200",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.0.1",
    "192.0.2.1",
    "192.88.99.1",
    "192.168.0.1",
    "198.18.0.1",
    "198.19.255.255",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "239.255.255.255",
    "240.0.0.1",
    "255.255.255.255"
  ])("knows that %s isn't", (address) => {
    expect(isPublic(address)).toBe(false)
  })

  it.each([
    "::",
    "::1",
    "0:0:0:0:0:0:0:1",
    // An IPv4 address in an IPv6 one, in each of the ways there are.
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:8.8.8.8",
    "::127.0.0.1",
    "::ffff:0:127.0.0.1",
    "64:ff9b::7f00:1",
    "64:ff9b:1::1",
    "2002:7f00:1::",
    "2001:0:7f00:1::",
    "100::1",
    "2001:db8::1",
    "3fff::1",
    "5f00::1",
    "fc00::1",
    "fd00:ec2::254",
    "fe80::1",
    "fe80::1%eth0",
    "fec0::1",
    "ff02::1",
    "2606:4700:4700::1111%eth0"
  ])("knows that %s isn't either", (address) => {
    expect(isPublic(address)).toBe(false)
  })

  it.each(["", "localhost", "127.1", "0x7f.0.0.1", "2130706433", "127.0.0.1 ", "example.com"])(
    "takes no text that isn't an address for a public one: %o",
    (text) => {
      expect(isPublic(text)).toBe(false)
    }
  )
})
