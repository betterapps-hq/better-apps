import { z } from "zod"

const email = z.email()

/** Whether an email address could be one. */
export const checkEmail = ({ value }: { value: string }) =>
  !value || email.safeParse(value).success ? undefined : "Enter an email address, such as alex@example.com."

const webAddress = z.url({ protocol: /^https?$/, hostname: z.regexes.domain })

/** A web address as someone types it, such as `example.com/privacy`, or `null` when it isn't one. */
export function readWebAddress(typed: string): string | null {
  const address = typed.trim()
  const { success, data } = webAddress.safeParse(/^https?:/i.test(address) ? address : `https://${address}`)
  return success ? data : null
}

/** A web address without its start, as people type it. */
export const writeWebAddress = (address: string): string => address.replace(/^https:\/\//, "").replace(/\/$/, "")

/** Whether a web address could be one. */
export const checkWebAddress = ({ value }: { value: string }) =>
  !value.trim() || readWebAddress(value) ? undefined : "Enter a web address, such as example.com/privacy."

type Check = (field: { value: string }) => string | undefined

/** Whether it's filled in, and then whether it passes another check. */
export const checkGiven =
  (words: string, check?: Check): Check =>
  (field) =>
    field.value.trim() ? check?.(field) : words

/** The shortest password an account can have. The server checks it too. */
export const shortestPassword = 10

export const checkPassword: Check = ({ value }) =>
  value.length < shortestPassword ? `Use at least ${shortestPassword} characters.` : undefined
