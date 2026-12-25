/** Reads a list to its end, one page after another. */
export async function everyPage<Page extends { cursor: string | null }>(
  read: (cursor?: string) => Promise<Page>,
  from?: string
): Promise<Page[]> {
  const page = await read(from)
  return page.cursor ? [page, ...(await everyPage(read, page.cursor))] : [page]
}
