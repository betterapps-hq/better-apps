import type { Copy } from "./webhooks"

type Attempt = Pick<NonNullable<Copy["lastAttempt"]>, "status" | "statusCode" | "error">

/** How one try went, for the list of them. */
export function describeAttempt({ status, error }: Attempt): string {
  if (status === "delivered") {
    return "It arrived"
  }
  switch (error) {
    case "BLOCKED_ADDRESS":
      return "Its address isn’t public"
    case "TOO_LARGE":
      return "Too long for the queue"
    case "TIMEOUT":
    case "UNREACHABLE":
      return "No reply"
    case null:
      return "It replied with an error"
  }
}

/** Why a test didn't arrive: what to look at, and what the app said. */
export interface TestProblem {
  about: string
  /** What goes after the app's name, such as "says: page not found". */
  said: string
  /** Whether the app may not have its secret yet. */
  isAboutSecret?: boolean
}

const isBetween = (code: number, from: number, to: number) => code >= from && code <= to

/** Why an address didn't take a test. */
export function whyNotAtAddress({ statusCode, error }: Attempt): TestProblem {
  if (statusCode === null) {
    return error === "TIMEOUT"
      ? { about: "It took too long to answer. Is the address right?", said: "didn’t answer in time" }
      : { about: "Nothing answered at the address you gave us. Is it right?", said: "didn’t answer" }
  }
  if (statusCode === 404 || statusCode === 410) {
    return {
      about: "There’s no page at the address you gave us. Is the end of it right?",
      said: "says: page not found"
    }
  }
  if (statusCode === 401 || statusCode === 403) {
    return {
      about: "It didn’t let our test in. Does it have the secret yet?",
      said: "says: not allowed",
      isAboutSecret: true
    }
  }
  if (isBetween(statusCode, 300, 399)) {
    return { about: "That address leads to another one. Use the one it leads to.", said: "says: moved" }
  }
  return {
    about: "It got our test, but couldn’t save it. Ask whoever runs it to take a look.",
    said: `says: error ${statusCode}`
  }
}

/** Why a queue didn't take a test. */
export function whyNotInQueue({ statusCode }: Attempt): TestProblem {
  if (statusCode === null) {
    return { about: "Cloudflare didn’t answer. Try again in a moment.", said: "didn’t answer" }
  }
  if (statusCode === 401 || statusCode === 403) {
    return {
      about: "Cloudflare didn’t let our test in. Does the token have the Queues Edit permission?",
      said: "says: not allowed"
    }
  }
  if (statusCode === 404) {
    return { about: "There’s no queue with these IDs. Are they right?", said: "says: queue not found" }
  }
  return {
    about: "Cloudflare couldn’t take our test. Check the queue, then try again.",
    said: `says: error ${statusCode}`
  }
}

/** How long something took, such as "0.2 seconds" or "1 second". */
export function inSeconds(durationMs: number): string {
  const seconds = Math.max(0.1, Math.round(durationMs / 100) / 10)
  return `${seconds} ${seconds === 1 ? "second" : "seconds"}`
}
