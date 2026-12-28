/** Runs jobs with at most `width` at once. */
export async function each<Item>(
  items: readonly Item[],
  width: number,
  job: (item: Item) => Promise<void>
): Promise<void> {
  const queue = [...items]
  await Promise.all(
    Array.from({ length: Math.min(width, queue.length) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
        await job(item)
      }
    })
  )
}
