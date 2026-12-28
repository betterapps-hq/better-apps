import { format, parseISO } from "date-fns"
import { z } from "zod"
import type { Question } from "../questions/question"
import { answerFiles } from "../server/recordTypes"
import { agreed } from "./answerValues"

const email = z.email()
const day = z.iso.date()

/** The most letters an answer can have. */
export const longest = { shortText: 200, longText: 5000 }

/** The most files in one answer, for all its questions together. */
export const mostFiles = answerFiles.maxFiles

const asDay = (value: string) => format(parseISO(value), "MMMM d")

/** Such as "from 1 to 3", "1 or more" or "3 or less". */
function describeRange({ lowest, highest }: Question): string {
  if (lowest !== null && highest !== null) {
    return `Type a number from ${lowest} to ${highest}.`
  }
  return lowest === null ? `Type ${highest} or less.` : `Type ${lowest} or more.`
}

function whyNotNumber(question: Question, value: string): string | undefined {
  const { lowest, highest } = question
  const number = Number(value)
  if (value.trim() === "" || !Number.isFinite(number)) {
    return "Type a number, such as 3."
  }
  if (highest !== null && number > highest) {
    return `That’s more than ${highest}. ${describeRange(question)}`
  }
  return lowest !== null && number < lowest ? `That’s less than ${lowest}. ${describeRange(question)}` : undefined
}

function whyNotDay({ firstDay, lastDay }: Question, value: string): string | undefined {
  if (!day.safeParse(value).success) {
    return "Pick a day."
  }
  if (firstDay && value < firstDay) {
    return `Pick ${asDay(firstDay)} or later.`
  }
  return lastDay && value > lastDay ? `Pick ${asDay(lastDay)} or earlier.` : undefined
}

function whyNotEmail(value: string): string | undefined {
  if (email.safeParse(value).success) {
    return undefined
  }
  const [name, host] = value.split("@")
  if (host === undefined) {
    return "Add an @ and the rest of the address."
  }
  return name && /^[\w-]+$/.test(host)
    ? "Add the end of the address, such as .com"
    : "Check the address. It should look like alex@example.com"
}

/** What to say when a question that has to be answered is empty. */
const empty: Record<Question["kind"], string> = {
  shortText: "This one has to be answered.",
  longText: "This one has to be answered.",
  email: "Type your email address.",
  number: "Type a number.",
  date: "Pick a day.",
  oneChoice: "Pick one.",
  severalChoices: "Pick at least one.",
  dropdown: "Pick one.",
  rating: "Pick from 1 to 5.",
  file: "Add a file.",
  agreement: "Tick this to go on."
}

/** Why a question's answer can't be sent, or nothing. The page and the server both ask. */
export function whyNotAnswer(question: Question, values: readonly string[]): string | undefined {
  const [value = ""] = values
  if (values.every((each) => !each.trim())) {
    return question.isRequired ? empty[question.kind] : undefined
  }
  // The page never sends these. A program could, to be counted more than once.
  const isRepeated = new Set(values).size < values.length
  if (question.kind !== "severalChoices" && question.kind !== "file" && values.length > 1) {
    return "Give one answer."
  }
  const isOption = (id: string) => question.options.some((option) => option.id === id)
  switch (question.kind) {
    case "shortText":
    case "longText": {
      const most = longest[question.kind]
      return value.length > most ? `Use at most ${most.toLocaleString("en")} letters.` : undefined
    }
    case "email": {
      return whyNotEmail(value)
    }
    case "number": {
      return whyNotNumber(question, value)
    }
    case "date": {
      return whyNotDay(question, value)
    }
    case "oneChoice":
    case "dropdown": {
      return isOption(value) ? undefined : "Pick one of these."
    }
    case "severalChoices": {
      return !isRepeated && values.every(isOption) ? undefined : "Pick from these."
    }
    case "rating": {
      return /^[1-5]$/.test(value) ? undefined : "Pick from 1 to 5."
    }
    case "file": {
      if (isRepeated) {
        return "Add each file once."
      }
      return values.length > mostFiles ? `Add up to ${mostFiles} files.` : undefined
    }
    case "agreement": {
      return value === agreed ? undefined : empty.agreement
    }
  }
}
