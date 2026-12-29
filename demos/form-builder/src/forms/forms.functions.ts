import { notFound } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { readTroubles } from "../server/copies.server"
import {
  changeAddress,
  closeForm,
  createForm,
  deleteForm,
  dropChanges,
  duplicateForm,
  openForm,
  publishForm,
  readForm,
  Refused,
  saveClosedWords,
  saveDraft
} from "../server/forms.server"
import { managerMiddleware, memberMiddleware } from "../server/memberMiddleware"
import { formContentSchema } from "./formContent"

const formId = z.string().max(100)
const words = z.string().trim().min(1).max(300)

/** A form for its team, with the copies that didn't arrive. One that's deleted, or another organization's, isn't there. */
export const getForm = createServerFn({ method: "GET" })
  .middleware([memberMiddleware])
  .validator(z.object({ formId }))
  .handler(async ({ context: { member }, data }) => {
    try {
      const [form, troubles] = await Promise.all([readForm(member, data.formId), readTroubles(member, data.formId)])
      return { ...form, troubles }
    } catch (error) {
      throw error instanceof Refused ? notFound() : error
    }
  })

/** Makes a form, and gives back its id. */
export const makeForm = createServerFn({ method: "POST" })
  .middleware([memberMiddleware])
  .validator(formContentSchema.partial())
  .handler(({ context: { member }, data }) => createForm(member, data))

export const copyForm = createServerFn({ method: "POST" })
  .middleware([memberMiddleware])
  .validator(z.object({ formId }))
  .handler(({ context: { member }, data }) => duplicateForm(member, data.formId))

/** Saves what the team is working on, and gives back when, which the next save is based on. */
export const keepDraft = createServerFn({ method: "POST" })
  .middleware([memberMiddleware])
  .validator(z.object({ formId, draft: formContentSchema, basedOn: z.date() }))
  .handler(({ context: { member }, data }) => saveDraft(member, data.formId, data.draft, data.basedOn))

export const publish = createServerFn({ method: "POST" })
  .middleware([memberMiddleware])
  .validator(z.object({ formId }))
  .handler(({ context: { member }, data }) => publishForm(member, data.formId))

export const dropDraft = createServerFn({ method: "POST" })
  .middleware([memberMiddleware])
  .validator(z.object({ formId }))
  .handler(({ context: { member }, data }) => dropChanges(member, data.formId))

export const stopAnswers = createServerFn({ method: "POST" })
  .middleware([memberMiddleware])
  .validator(z.object({ formId, words }))
  .handler(({ context: { member }, data }) => closeForm(member, data.formId, data.words))

export const takeAnswers = createServerFn({ method: "POST" })
  .middleware([memberMiddleware])
  .validator(z.object({ formId }))
  .handler(({ context: { member }, data }) => openForm(member, data.formId))

export const changeClosedWords = createServerFn({ method: "POST" })
  .middleware([memberMiddleware])
  .validator(z.object({ formId, words }))
  .handler(({ context: { member }, data }) => saveClosedWords(member, data.formId, data.words))

export const moveForm = createServerFn({ method: "POST" })
  .middleware([memberMiddleware])
  .validator(z.object({ formId, slug: z.string().trim().max(60) }))
  .handler(({ context: { member }, data }) => changeAddress(member, data.formId, data.slug))

export const removeForm = createServerFn({ method: "POST" })
  .middleware([managerMiddleware])
  .validator(z.object({ formId }))
  .handler(({ context: { member }, data }) => deleteForm(member, data.formId))
