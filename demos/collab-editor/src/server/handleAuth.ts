import type { Auth } from "better-auth"

/** What this needs of a Better Auth instance, whatever its plugins. */
type SignIns = Pick<Auth, "handler"> & { api: Pick<Auth["api"], "getSession"> }

const startsSession = ({ url }: Request) => /\/sign-(in|up)\//.test(new URL(url).pathname)

/**
 * Answers a request to Better Auth. Its guest plugin looks up the session someone had before they signed in, and when
 * that has ended, deletes the cookie of the new one too. So a request to sign in only brings a session that's still on.
 */
export async function handleAuth(auth: SignIns, request: Request): Promise<Response> {
  const { headers } = request
  if (!startsSession(request) || !headers.has("cookie") || (await auth.api.getSession({ headers }))) {
    return auth.handler(request)
  }
  const withoutCookies = new Headers(headers)
  withoutCookies.delete("cookie")
  return auth.handler(new Request(request, { headers: withoutCookies }))
}
