// What fields check when their form is sent, and not when someone leaves one: words that appear then would move the button
// they're about to press.
import { z } from "zod"

const email = z.email()

/** Whether an email address could be one. */
export const checkEmail = ({ value }: { value: string }) =>
  !value || email.safeParse(value).success ? undefined : "Enter an email address, such as alex@example.com."

/** Whether it's a whole number that's at least one, and at most `most`. */
export const checkCount =
  (most = Infinity) =>
  ({ value }: { value: string }) => {
    const number = Number(value)
    if (Number.isInteger(number) && number >= 1 && number <= most) {
      return undefined
    }
    return most === Infinity ? "Enter a whole number, 1 or more." : `Enter 1 to ${most.toLocaleString("en")}.`
  }

type Check = (field: { value: string }) => string | undefined

/** Whether it's filled in, and then whether it passes another check. */
export const checkGiven =
  (words: string, check?: Check): Check =>
  (field) =>
    field.value ? check?.(field) : words
