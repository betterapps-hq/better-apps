/**
 * A link's address as people write it, such as `btap.app/s/open-day`: without the protocol, which nobody reads, and the
 * parts that only your machine needs.
 */
export const shownAddress = (address: string) =>
  address.replace(/^https?:\/\//, "").replace(/^(.+\.[^.]+)\.[^.]+\.localhost(:\d+)?(?=\/|$)/, "$1")
