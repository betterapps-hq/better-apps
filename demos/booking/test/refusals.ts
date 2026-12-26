/** The code a refused call has, such as `TAKEN`, or `null` when it went through. */
export const refusalOf = async (call: Promise<unknown>): Promise<unknown> =>
  call.then(
    () => null,
    (error: unknown) => (error instanceof Error && "code" in error ? error.code : error)
  )
