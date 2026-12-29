// The app's own tables. Links, files and domains stay in their features' tables.
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"
import type { FormContent } from "../src/forms/formContent"

const moment = (name: string) => integer(name, { mode: "timestamp_ms" })

/** What an organization's forms and posters look like, and where people reach it. */
export const brand = sqliteTable("brand", {
  orgId: text("org_id").primaryKey(),
  /** Such as `#2C51D2`. */
  color: text("color").notNull(),
  logoFileId: text("logo_file_id"),
  /** The colors found in the logo, most of it first. */
  logoColors: text("logo_colors", { mode: "json" }).$type<string[]>().notNull(),
  /** Where people who answer can write to. */
  contactEmail: text("contact_email"),
  privacyUrl: text("privacy_url")
})

export const form = sqliteTable(
  "form",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    createdBy: text("created_by"),
    /** The end of its address, such as `whats-broken`, once it's published. Earlier ones are in `formAddress`. */
    slug: text("slug"),
    status: text("status", { enum: ["draft", "open", "closed"] }).notNull(),
    /** What the team is working on. People see the published version. */
    draft: text("draft", { mode: "json" }).$type<FormContent>().notNull(),
    versionId: text("version_id"),
    closedAt: moment("closed_at"),
    /** What people read while it's closed. */
    closedWords: text("closed_words").notNull(),
    /** The number of its latest answer. It only goes up, so a deleted answer's number isn't used again. */
    lastNumber: integer("last_number").notNull(),
    createdAt: moment("created_at").notNull(),
    updatedAt: moment("updated_at").notNull()
  },
  (table) => [index("form_org_idx").on(table.orgId, table.createdAt)]
)

/** Every address a form has had, so old links and posters keep working. */
export const formAddress = sqliteTable(
  "form_address",
  {
    orgId: text("org_id").notNull(),
    slug: text("slug").notNull(),
    formId: text("form_id")
      .notNull()
      .references(() => form.id, { onDelete: "cascade" })
  },
  (table) => [primaryKey({ columns: [table.orgId, table.slug] }), index("form_address_form_idx").on(table.formId)]
)

/** A form as it was published. An answer belongs to the one it was given to. */
export const formVersion = sqliteTable(
  "form_version",
  {
    id: text("id").primaryKey(),
    formId: text("form_id")
      .notNull()
      .references(() => form.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    content: text("content", { mode: "json" }).$type<FormContent>().notNull(),
    publishedAt: moment("published_at").notNull(),
    publishedBy: text("published_by")
  },
  (table) => [uniqueIndex("form_version_form_number_idx").on(table.formId, table.number)]
)

/** One person's answer to a whole form. Its id comes from the page's own secret, so sending it twice saves it once. */
export const formResponse = sqliteTable(
  "form_response",
  {
    id: text("id").primaryKey(),
    formId: text("form_id")
      .notNull()
      .references(() => form.id, { onDelete: "cascade" }),
    versionId: text("version_id").notNull(),
    number: integer("number").notNull(),
    /** The code of the short link it came by, or `null` for the form's own address. */
    via: text("via"),
    createdAt: moment("created_at").notNull(),
    changedAt: moment("changed_at")
  },
  (table) => [
    uniqueIndex("form_response_form_number_idx").on(table.formId, table.number),
    index("form_response_form_created_idx").on(table.formId, table.createdAt)
  ]
)

/** The answer to one question. Several choices or files make several rows, so the database can count them. */
export const formAnswer = sqliteTable(
  "form_answer",
  {
    responseId: text("response_id")
      .notNull()
      .references(() => formResponse.id, { onDelete: "cascade" }),
    questionId: text("question_id").notNull(),
    position: integer("position").notNull(),
    formId: text("form_id").notNull(),
    /** The option's or file's id, or what was typed or picked. */
    value: text("value").notNull(),
    /** What a person reads, such as the option's words or the file's name. */
    words: text("words").notNull()
  },
  (table) => [
    primaryKey({ columns: [table.responseId, table.questionId, table.position] }),
    index("form_answer_question_value_idx").on(table.formId, table.questionId, table.value)
  ]
)

/** What an answer was before someone changed it. */
export const formAnswerChange = sqliteTable(
  "form_answer_change",
  {
    id: text("id").primaryKey(),
    responseId: text("response_id")
      .notNull()
      .references(() => formResponse.id, { onDelete: "cascade" }),
    questionId: text("question_id").notNull(),
    before: text("before").notNull(),
    changedAt: moment("changed_at").notNull()
  },
  (table) => [index("form_answer_change_response_idx").on(table.responseId, table.changedAt)]
)

/**
 * What an event was about, by the event's own id. The log of copies has only that id, so this is how a page says which
 * answer a copy is of, also after someone changed or deleted it.
 */
export const formEvent = sqliteTable(
  "form_event",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    /** The form it was about, which can be gone. */
    formId: text("form_id").notNull(),
    /** The answer it was about, which can be gone too, or `null` for the form itself. */
    responseId: text("response_id"),
    /** That answer's number. */
    number: integer("number"),
    /** What the answer or the form was called then. */
    title: text("title").notNull(),
    createdAt: moment("created_at").notNull()
  },
  (table) => [
    index("form_event_org_idx").on(table.orgId, table.createdAt),
    index("form_event_response_idx").on(table.responseId, table.createdAt)
  ]
)

/** How many answers a network sent lately. The key is a hash, so no address is kept. */
export const sendingLimit = sqliteTable("sending_limit", {
  key: text("key").primaryKey(),
  startedAt: moment("started_at").notNull(),
  count: integer("count").notNull()
})

/** The one row that says the sample café is there, or on its way. */
export const demoSeed = sqliteTable("demo_seed", {
  id: text("id").primaryKey(),
  startedAt: moment("started_at").notNull(),
  /** Renewed for as long as something is adding it. */
  aliveAt: moment("alive_at"),
  finishedAt: moment("finished_at")
})
