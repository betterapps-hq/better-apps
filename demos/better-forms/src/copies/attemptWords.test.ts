import { expect, it } from "vite-plus/test"
import { describeAttempt, inSeconds, whyNotAtAddress, whyNotInQueue } from "./attemptWords"

const refused = (statusCode: number) => ({ status: "failed" as const, statusCode, error: null })
const failed = (error: "TIMEOUT" | "UNREACHABLE" | "BLOCKED_ADDRESS" | "TOO_LARGE") => ({
  status: "failed" as const,
  statusCode: null,
  error
})

it("says how one try went", () => {
  expect(describeAttempt({ status: "delivered", statusCode: 200, error: null })).toBe("It arrived")
  expect(describeAttempt(refused(500))).toBe("It replied with an error")
  expect(describeAttempt(failed("TIMEOUT"))).toBe("No reply")
  expect(describeAttempt(failed("UNREACHABLE"))).toBe("No reply")
  expect(describeAttempt(failed("BLOCKED_ADDRESS"))).toBe("Its address isn’t public")
  expect(describeAttempt(failed("TOO_LARGE"))).toBe("Too long for the queue")
})

it("says what an app said to a test", () => {
  expect(whyNotAtAddress(refused(410)).said).toBe("says: page not found")
  expect(whyNotAtAddress(refused(403))).toMatchObject({ said: "says: not allowed", isAboutSecret: true })
  expect(whyNotAtAddress(refused(301)).said).toBe("says: moved")
  expect(whyNotAtAddress(refused(503)).said).toBe("says: error 503")
  expect(whyNotAtAddress(failed("TIMEOUT")).said).toBe("didn’t answer in time")
  expect(whyNotAtAddress(failed("UNREACHABLE")).said).toBe("didn’t answer")
})

it("says what Cloudflare said to a test", () => {
  expect(whyNotInQueue(refused(401)).said).toBe("says: not allowed")
  expect(whyNotInQueue(refused(404)).said).toBe("says: queue not found")
  expect(whyNotInQueue(refused(429)).said).toBe("says: error 429")
  expect(whyNotInQueue(failed("TIMEOUT")).said).toBe("didn’t answer")
})

it("says how long something took", () => {
  expect([4, 180, 1_020, 2_400].map(inSeconds)).toEqual(["0.1 seconds", "0.2 seconds", "1 second", "2.4 seconds"])
})
