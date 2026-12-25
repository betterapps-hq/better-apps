const list = new Intl.ListFormat("en-GB")

/** Such as "Ada, Grace and Omar". */
export const joinNames = (names: readonly string[]) => list.format(names)

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

/** The initials of a name, for avatars. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/)
  return (words.length > 1 ? `${words[0]![0]}${words.at(-1)![0]}` : name.trim().slice(0, 2)).toUpperCase()
}

/** Such as "1 seat" or "3 seats". */
export const count = (amount: number, one: string, many = `${one}s`) => `${amount} ${amount === 1 ? one : many}`

/** An address as people write it, such as `book.example.com/s/guitar`, without the parts that only your machine needs. */
export function shownAddress(address: string): string {
  const { host, pathname } = new URL(address)
  const custom = /^(.+\.[^.]+)\.booking\.localhost(?::\d+)?$/.exec(host)?.[1]
  return `${custom ?? host}${pathname === "/" ? "" : pathname}`
}
