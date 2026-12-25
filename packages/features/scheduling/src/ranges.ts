/** A stretch of time, in milliseconds since 1970. It ends just before `end`. */
export type Range = { start: number; end: number }

export const overlaps = (a: Range, b: Range) => a.start < b.end && a.end > b.start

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

/** Whether none of some merged ranges overlaps a time. Halves the list each step, since a month has many slots to ask for. */
export function isClear(ranges: readonly Range[], time: Range): boolean {
  let [low, high] = [0, ranges.length]
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (ranges[middle]!.end > time.start) {
      high = middle
    } else {
      low = middle + 1
    }
  }
  const next = ranges[low]
  return next === undefined || next.start >= time.end
}

/** Whether one of some merged ranges has all of a time in it. */
export const isWithin = (ranges: readonly Range[], { start, end }: Range): boolean =>
  ranges.some((range) => range.start <= start && range.end >= end)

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
