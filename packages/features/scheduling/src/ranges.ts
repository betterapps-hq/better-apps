/** A stretch of time, in milliseconds since 1970. It ends just before `end`. */
export type Range = { start: number; end: number }

export const overlaps = (a: Range, b: Range) => a.start < b.end && a.end > b.start

export const covers = (outer: Range, inner: Range) => outer.start <= inner.start && outer.end >= inner.end

/** The same time in as few ranges as possible, the earliest first. Ranges that touch become one. */
export function merge(ranges: readonly Range[]): Range[] {
  const merged: Range[] = []
  for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1)
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end)
    } else if (range.end > range.start) {
      merged.push({ ...range })
    }
  }
  return merged
}

/** The time that's in both. Each list has to be merged. */
export function intersect(a: readonly Range[], b: readonly Range[]): Range[] {
  const shared: Range[] = []
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    const [one, other] = [a[i]!, b[j]!]
    const start = Math.max(one.start, other.start)
    const end = Math.min(one.end, other.end)
    if (start < end) {
      shared.push({ start, end })
    }
    if (one.end < other.end) {
      i += 1
    } else {
      j += 1
    }
  }
  return shared
}

/** The time in the first list that isn't in the second. Each list has to be merged. */
export function subtract(from: readonly Range[], taken: readonly Range[]): Range[] {
  return from.flatMap((range) => {
    const left: Range[] = []
    let { start } = range
    for (const gap of taken) {
      if (gap.end <= start || gap.start >= range.end) {
        continue
      }
      if (gap.start > start) {
        left.push({ start, end: gap.start })
      }
      start = Math.max(start, gap.end)
    }
    return start < range.end ? [...left, { start, end: range.end }] : left
  })
}
