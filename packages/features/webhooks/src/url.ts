/** The longest address that a destination can have. */
export const longestUrl = 2048

// Names that only mean something on one computer or inside a network.
const localName =
  /(?:^|\.)(?:localhost|localdomain|local|internal|intranet|lan|home|corp|home\.arpa|test|invalid|onion)$/

/** Whether a hostname is an IP address. Parsing an address has turned `0x7f.1` and `2130706433` into `127.0.0.1`. */
const isIpAddress = (hostname: string) => hostname.startsWith("[") || /^\d+(?:\.\d+){3}$/.test(hostname)

/**
 * Says why requests can't go to an address, or `null` when they can. What its hostname points to is for the sender to
 * check, right before it connects.
 */
export function findUrlProblem(text: string, { allowLocal }: { allowLocal: boolean }): string | null {
  if (!URL.canParse(text)) {
    return "Use a full address, such as https://example.com/webhooks."
  }
  const { protocol, username, password, hostname } = new URL(text)
  if (protocol !== "https:" && !(allowLocal && protocol === "http:")) {
    return "Use an address that starts with https://."
  }
  if (username !== "" || password !== "") {
    return "Remove the user name and password from the address."
  }
  if (allowLocal) {
    return null
  }
  const host = hostname.replace(/\.+$/, "").toLowerCase()
  if (isIpAddress(host)) {
    return "Use a hostname instead of an IP address."
  }
  return !host.includes(".") || localName.test(host) ? "Use an address that anyone on the internet can reach." : null
}
