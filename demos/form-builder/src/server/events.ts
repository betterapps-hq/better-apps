// What the app's own code says happened, and what of it other apps get. Generating the schema loads this in Node without
// a bundler, so it only imports packages.
import { defineEvent } from "better-apps"

/** A form, as other apps get it. */
export interface SentForm {
  id: string
  name: string
}

/** One answer, as other apps get it: in the words that people read. */
export interface SentResponse {
  id: string
  /** What the team sees it called, such as "Red bicycle". */
  title: string
  /** The end of the short link it came by, or `null` for the form's own address. */
  via: string | null
  /** The questions that have an answer, in the form's order. */
  answers: { label: string; value: string }[]
}

/** What happened to a form. Other apps don't get `orgId`, since every event says that by itself. */
export interface FormEvent {
  orgId: string
  form: SentForm
}

/** What happened to one answer. */
export interface ResponseEvent extends FormEvent {
  response: SentResponse
}

/** Whose event it is, so a feature that hears every event of an organization gets it too. */
const getOrgId = ({ orgId }: FormEvent) => orgId

const form: SentForm = { id: "3f0c9a52-7d1e-4b86-9c55-2a8e4b7d6f10", name: "What’s broken?" }

const response: SentResponse = {
  id: "9b1f2c7e4d5a60837ee21c4f6b8d9a03",
  title: "Red bicycle",
  via: "library",
  answers: [
    { label: "What are you bringing?", value: "Red bicycle" },
    { label: "What kind of thing is it?", value: "Bike" },
    { label: "What’s wrong with it?", value: "The back brake rubs." },
    { label: "How much do you love it?", value: "5 of 5" },
    { label: "Your name", value: "Mei Tanaka" }
  ]
}

/** Examples need every field, also the ones that stay here. */
const orgId = ""

const formEvent = defineEvent<FormEvent>({ getOrgId, omit: ["orgId"], example: { orgId, form } })
const responseEvent = defineEvent<ResponseEvent>({ getOrgId, omit: ["orgId"], example: { orgId, form, response } })

/** What the app's own code says happened. */
export const events = {
  "form.published": formEvent,
  "form.closed": formEvent,
  "form.deleted": defineEvent<FormEvent & { responseIds: string[] }>({
    getOrgId,
    omit: ["orgId", "responseIds"],
    example: { orgId, form, responseIds: [] }
  }),
  "response.created": responseEvent,
  "response.updated": responseEvent,
  /** Its number goes along for the app itself, since the answer is gone by then. */
  "response.deleted": defineEvent<ResponseEvent & { number: number }>({
    getOrgId,
    omit: ["orgId", "number"],
    example: { orgId, form, response, number: 34 }
  }),
  /** Only for the app itself: answers of a deleted form whose files and private links still have to go. */
  "responses.remaining": defineEvent<{ responseIds: string[] }>()
}
