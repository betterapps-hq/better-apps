let current: Request | null = null
let last: Promise<unknown> = Promise.resolve()

/** The request that's being handled. */
export function getRequest(): Request {
  if (!current) {
    throw new Error("The site isn’t handling a request.")
  }
  return current
}

/** Handles requests one at a time, since a browser can't tell what belongs to which. */
export const createServerEntry = ({ fetch }: { fetch(): Promise<Response> }) => ({
  fetch(request: Request): Promise<Response> {
    const handle = async () => {
      current = request
      try {
        return await fetch()
      } finally {
        current = null
      }
    }
    const answer = last.then(handle)
    last = answer.catch(() => undefined)
    return answer
  }
})
