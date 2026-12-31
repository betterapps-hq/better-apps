const list = new Intl.ListFormat("en-US")

/** Such as "Alex, Nadia, and Theo". */
export const joinNames = (names: readonly string[]) => list.format(names)

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

/** The initials of a name, for someone without a picture. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/)
  return (words.length > 1 ? `${words[0]![0]}${words.at(-1)![0]}` : name.trim().slice(0, 2)).toUpperCase()
}

/** Such as "1 answer" or "3 answers". */
export const count = (amount: number, one: string, many = `${one}s`) =>
  `${amount.toLocaleString("en-US")} ${amount === 1 ? one : many}`

/** Whether someone typed a name to say they mean it. Capitals and the kind of apostrophe don't matter. */
export function isSameName(typed: string, name: string): boolean {
  const plain = (words: string) => words.trim().toLowerCase().replaceAll(/[‘’]/g, "'").replaceAll(/\s+/g, " ")
  return plain(typed) === plain(name)
}

/** A file's size, such as "2.4 MB". */
export function fileSize(bytes: number): string {
  const megabytes = bytes / (1024 * 1024)
  if (megabytes >= 1) {
    return `${megabytes >= 10 ? Math.round(megabytes) : megabytes.toFixed(1)} MB`
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}
