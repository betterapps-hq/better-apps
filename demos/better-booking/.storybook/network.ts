/// <reference types="msw/vite/client" />
import { createApiMock } from "@buildkitgg/api-mocker"
import { http } from "msw"
import { network } from "virtual:msw"
import { answer } from "../test/answer"
import { currentVisit } from "../test/visit"

/** The page's request, sent to the studio's own address. */
async function toStudio(request: Pick<Request, "url" | "method" | "headers" | "arrayBuffer">): Promise<Request> {
  const { pathname, search } = new URL(request.url)
  return new Request(new URL(`${pathname}${search}`, currentVisit().studio.url), {
    method: request.method,
    headers: request.headers,
    body: ["GET", "HEAD"].includes(request.method) ? null : await request.arrayBuffer()
  })
}

/** Answers some of a story's requests in the studio's place, such as one that fails. The next story starts without it. */
export const api = createApiMock(network)

// From the start of the address: the app's own `src/routes/api` files come over the network here too.
const calls = new RegExp(`^${location.origin}/api/(?:apps|auth)/`)

/** Answers what pages ask the site for with the open studio. Everything else is Storybook's own. */
export async function answerRequests(): Promise<void> {
  network.configure({
    onUnhandledFrame: "bypass",
    handlers: [http.all(calls, async ({ request }) => answer(await toStudio(request)))]
  })
  await network.enable()
}
