import { AttachmentsError } from "@better-apps/attachments"
import { chunk } from "@buildkitgg/typescript-utils"
import { form, formAnswer, formAnswerChange, formResponse, formVersion } from "@schema"
import type { Actor } from "better-apps"
import { addMinutes } from "date-fns"
import { waitUntil } from "void"
import { and, db, desc, eq, exists, gt, inArray, like, sql } from "void/db"
import type { Answers, AnswerValues } from "../answers/answerValues"
import { describeAnswer, type AnswerSummary } from "../answers/describeAnswer"
import { mostFiles, whyNotAnswer } from "../answers/whyNotAnswer"
import { answerWords, joinWords } from "../answers/words"
import { takesFile, wrongType } from "../files/fileTypes"
import { readyQuestions, type FormContent } from "../forms/formContent"
import { everyQuestion } from "../questions/everyQuestion"
import type { Question } from "../questions/question"
import { app, identity } from "./app.server"
import { digestOf } from "./digest"
import { filesOf, takeOff, type ShownFile } from "./files.server"
import { ownForm, Refused } from "./forms.server"
import { isAmong } from "./isAmong"
import { linkNames } from "./links.server"
import type { Member } from "./member.server"
import { responseType } from "./recordTypes"
import { maySend } from "./sendingLimit.server"
import { sentResponse } from "./sentResponse"

const isFile = ({ kind }: Question) => kind === "file"

/** The files given for all questions together, in their order. */
const filesIn = (questions: readonly Question[], values: AnswerValues) =>
  questions.filter(isFile).flatMap(({ id }) => values[id] ?? [])

/** What's wrong with an answer, by question. Empty when nothing is. */
export function findProblems(content: FormContent, values: AnswerValues): Record<string, string> {
  const questions = readyQuestions(content)
  return Object.fromEntries(
    questions.flatMap((question, index) => {
      const given = values[question.id] ?? []
      const extra = isFile(question) ? filesIn(questions.slice(0, index + 1), values).length - mostFiles : 0
      const problem =
        whyNotAnswer(question, given) ??
        (extra > 0 && given.length > 0
          ? `An answer can have up to ${mostFiles} files in all. Remove ${Math.min(extra, given.length)} here.`
          : undefined)
      return problem ? [[question.id, problem] as const] : []
    })
  )
}

const byId = (files: readonly ShownFile[] = []): Record<string, ShownFile> =>
  Object.fromEntries(files.map((file) => [file.id, file]))

type FileDetails = Pick<ShownFile, "name" | "contentType">

/** A file that whoever asks can see, or `null` for any other. One that was never sent is deleted after a while. */
async function findFile(fileId: string, request: Request) {
  try {
    return (await app.api.attachments.getFile({ fileId }, { request })).file
  } catch (error) {
    if (error instanceof AttachmentsError && error.code === "NOT_FOUND") {
      return null
    }
    throw error
  }
}

/**
 * The files someone uploaded for an answer they haven't sent, by id. Anyone else's aren't in it, nor is one that's on
 * another answer already or that's about to expire, since those can't go on this one.
 */
async function readDrafts(
  userId: string | undefined,
  fileIds: readonly string[],
  request: Request
): Promise<Map<string, FileDetails>> {
  const drafts = new Map<string, FileDetails>()
  if (userId) {
    const soon = addMinutes(new Date(), 1)
    // A program could ask for any number of them, and an answer with more than this is refused anyway.
    for (const fileId of fileIds.slice(0, mostFiles)) {
      const file = await findFile(fileId, request)
      if (file?.createdBy === userId && file.status === "ready" && file.expiresAt && file.expiresAt > soon) {
        drafts.set(fileId, file)
      }
    }
  }
  return drafts
}

/** Puts the files that someone uploaded on an answer of theirs. */
async function attachDrafts(responseId: string, actor: Actor | null, drafts: ReadonlyMap<string, FileDetails>) {
  if (drafts.size > 0 && actor) {
    await app.api.attachments.attach(
      { subjectType: responseType, subjectId: responseId, fileIds: [...drafts.keys()] },
      { author: { type: "user", userId: actor.userId } }
    )
  }
}

async function detachAll(responseId: string, fileIds: readonly string[]) {
  for (const fileId of fileIds) {
    await takeOff(responseType, responseId, fileId)
  }
}

/** Attaches the files of a saved answer that didn't make it onto it, such as when the server stopped in between. */
async function attachMissing(responseId: string, questions: readonly Question[], request: Request) {
  const fileQuestions = questions.filter(isFile).map(({ id }) => id)
  if (fileQuestions.length === 0) {
    return
  }
  const [saved, attached, actor] = await Promise.all([
    db
      .select({ fileId: formAnswer.value })
      .from(formAnswer)
      .where(and(eq(formAnswer.responseId, responseId), isAmong(formAnswer.questionId, fileQuestions))),
    filesOf(responseType, [responseId]),
    identity.getActor(request)
  ])
  const there = new Set((attached.get(responseId) ?? []).map(({ id }) => id))
  const missing = saved.map(({ fileId }) => fileId).filter((fileId) => !there.has(fileId))
  await attachDrafts(responseId, actor, await readDrafts(actor?.userId, missing, request))
}

/** What's wrong with the files given for some questions, by question. */
function findFileProblems(
  questions: readonly Question[],
  values: AnswerValues,
  files: ReadonlyMap<string, FileDetails>
): Record<string, string> {
  return Object.fromEntries(
    questions.filter(isFile).flatMap((question) => {
      const given = (values[question.id] ?? []).map((fileId) => files.get(fileId))
      if (given.some((file) => !file)) {
        return [[question.id, "This file didn’t arrive. Add it again."] as const]
      }
      return given.every((file) => file && takesFile(question, file.contentType))
        ? []
        : [[question.id, wrongType[question.accepts]] as const]
    })
  )
}

/** The rows that save an answer to some questions. */
function toRows(
  { id, formId }: { id: string; formId: string },
  questions: readonly Question[],
  values: AnswerValues,
  files: ReadonlyMap<string, FileDetails>
) {
  return questions.flatMap((question) =>
    (values[question.id] ?? []).map((value, position) => ({
      responseId: id,
      formId,
      questionId: question.id,
      position,
      value: value.trim(),
      words: answerWords(question, value.trim(), files.get(value)?.name)
    }))
  )
}

/** What someone answered to each question, from the rows that save it. */
function answersIn(
  rows: readonly Pick<ReturnType<typeof toRows>[number], "questionId" | "value" | "words">[]
): Answers {
  const answers: Answers = {}
  for (const { questionId, value, words } of rows) {
    answers[questionId] = [...(answers[questionId] ?? []), { value, words }]
  }
  return answers
}

export interface SentAnswer {
  formId: string
  versionId: string
  /** Made by the page and known to nobody else, so sending twice saves it once. */
  secret: string
  values: AnswerValues
  /** The code of the short link they came by. */
  via: string | null
}

/**
 * The id of the answer that a page sends with its secret. An answer's address has its id, and sending an answer again
 * gives its private link, so an id alone must not be enough for that.
 */
export async function responseIdFor(formId: string, secret: string): Promise<string> {
  return (await digestOf(`${formId}/${secret}`)).slice(0, 32)
}

export type SendResult =
  /** With its files, since the addresses that the page has may have expired while someone was filling it in. */
  | { state: "sent"; number: number; changeUrl: string | null; files: Record<string, ShownFile> }
  | { state: "closed" }
  /** Too many answers came from this network. */
  | { state: "busy" }
  | { state: "wrong"; problems: Record<string, string> }

/** The private link someone changes their answer with. */
async function changeLink(responseId: string): Promise<string | null> {
  const target = { subjectType: responseType, subjectId: responseId } as const
  const { links } = await app.api.shortLinks.list(target)
  const link = links[0] ?? (await app.api.shortLinks.create({ target, grantsView: true })).link
  return link.shortUrl
}

export async function sendAnswer(answer: SentAnswer, request: Request): Promise<SendResult> {
  const { formId, versionId, secret, values, via } = answer
  const id = await responseIdFor(formId, secret)
  const [found] = await db
    .select({ form, content: formVersion.content })
    .from(form)
    .innerJoin(formVersion, and(eq(formVersion.formId, form.id), eq(formVersion.id, versionId)))
    .where(eq(form.id, formId))
  if (!found) {
    throw new Refused("This form isn’t there anymore.")
  }
  const { content } = found
  const questions = readyQuestions(content)
  const isAllowed = content.thanks.allowsChanges
  const sent = async (number: number): Promise<SendResult> => ({
    state: "sent",
    number,
    changeUrl: isAllowed ? await changeLink(id) : null,
    files: questions.some(isFile) ? byId((await filesOf(responseType, [id])).get(id)) : {}
  })
  const [before] = await db.select().from(formResponse).where(eq(formResponse.id, id))
  if (before) {
    // The page sent it again because it never heard back.
    await attachMissing(id, questions, request)
    return sent(before.number)
  }
  if (found.form.status !== "open") {
    return { state: "closed" }
  }
  const actor = await identity.getActor(request)
  const files = await readDrafts(actor?.userId, filesIn(questions, values), request)
  const problems = { ...findFileProblems(questions, values, files), ...findProblems(content, values) }
  if (Object.keys(problems).length > 0) {
    return { state: "wrong", problems }
  }
  if (!(await maySend(request))) {
    return { state: "busy" }
  }
  // From the form while it's open, so one that closed since it was read takes nothing.
  const response = db
    .select({
      id: sql<string>`${id}`.as("id"),
      formId: form.id,
      versionId: sql<string>`${versionId}`.as("version_id"),
      number: sql<number>`${form.lastNumber} + 1`.as("number"),
      via: sql<string | null>`${via}`.as("via"),
      createdAt: sql<Date>`${Date.now()}`.as("created_at"),
      changedAt: sql<Date | null>`null`.as("changed_at")
    })
    .from(form)
    .where(and(eq(form.id, formId), eq(form.status, "open")))
  const rows = toRows({ id, formId }, questions, values, files)
  await app.emit(
    "response.created",
    {
      orgId: found.form.orgId,
      form: { id: formId, name: content.name },
      response: sentResponse({ id, via }, { questions }, answersIn(rows))
    },
    {
      batch: [
        db.insert(formResponse).select(response).onConflictDoNothing({ target: formResponse.id }),
        db
          .update(form)
          .set({ lastNumber: sql`${form.lastNumber} + 1` })
          .where(eq(form.id, formId)),
        ...rows.map((row) => db.insert(formAnswer).values(row))
      ],
      author: null,
      waitUntil
    }
  )
  const [saved] = await db.select({ number: formResponse.number }).from(formResponse).where(eq(formResponse.id, id))
  if (!saved) {
    return { state: "closed" }
  }
  await attachDrafts(id, actor, files)
  return sent(saved.number)
}

/** One change to an answer: what it was, and until when. */
export interface AnswerChange {
  questionId: string
  before: string
  changedAt: Date
}

/** One whole answer, with the form as it was when it was sent. */
export interface ResponseDetails {
  id: string
  number: number
  createdAt: Date
  changedAt: Date | null
  /** The short link it came by, as the team calls it. */
  from: string | null
  content: FormContent
  answers: Answers
  /** Each question's change that came last. */
  changes: AnswerChange[]
  files: Record<string, ShownFile>
  summary: AnswerSummary
}

type ResponseRow = typeof formResponse.$inferSelect

/** Reads whole answers from their rows, in the same order. */
async function withDetails(
  rows: readonly ResponseRow[],
  names: ReadonlyMap<string, string>
): Promise<ResponseDetails[]> {
  if (rows.length === 0) {
    return []
  }
  const ids = rows.map(({ id }) => id)
  const [answers, changes, versions, files] = await Promise.all([
    db.select().from(formAnswer).where(inArray(formAnswer.responseId, ids)).orderBy(formAnswer.position),
    db
      .select()
      .from(formAnswerChange)
      .where(inArray(formAnswerChange.responseId, ids))
      .orderBy(formAnswerChange.changedAt),
    db
      .select()
      .from(formVersion)
      .where(inArray(formVersion.id, [...new Set(rows.map(({ versionId }) => versionId))])),
    filesOf(responseType, ids)
  ])
  return rows.flatMap((row) => {
    const content = versions.find(({ id }) => id === row.versionId)?.content
    if (!content) {
      return []
    }
    const given = answersIn(answers.filter(({ responseId }) => responseId === row.id))
    const last = new Map(
      changes.filter(({ responseId }) => responseId === row.id).map((change) => [change.questionId, change])
    )
    return [
      {
        id: row.id,
        number: row.number,
        createdAt: row.createdAt,
        changedAt: row.changedAt,
        from: row.via ? (names.get(row.via) ?? row.via) : null,
        content,
        answers: given,
        changes: [...last.values()].map(({ questionId, before, changedAt }) => ({ questionId, before, changedAt })),
        files: byId(files.get(row.id)),
        summary: describeAnswer(content, given)
      }
    ]
  })
}

/** How many answers a page of the list has. Reading the ones after them takes a press. */
export const pageSize = 50

const newestFirst = desc(formResponse.number)

/** What a form asked each time it was published. */
export interface AskedVersion {
  id: string
  questions: Question[]
}

/** What a form has asked, newest first. */
export async function readVersions(formId: string): Promise<AskedVersion[]> {
  const versions = await db
    .select({ id: formVersion.id, content: formVersion.content })
    .from(formVersion)
    .where(eq(formVersion.formId, formId))
    .orderBy(desc(formVersion.number))
  return versions.map(({ id, content: { questions } }) => ({ id, questions }))
}

/** Every question a form has asked, also the ones that were taken off again. */
export const readEveryQuestion = async (formId: string): Promise<Question[]> =>
  everyQuestion(await readVersions(formId))

export interface WantedAnswers {
  formId: string
  search?: string | undefined
  /** How many to read. */
  show: number
  /** One to read in any case, such as the one a link is for. */
  open?: string | undefined
}

export interface FoundAnswers {
  answers: ResponseDetails[]
  /** How many there are in all that match. */
  found: number
  /** The one that was wanted, when it isn't in `answers`. */
  opened: ResponseDetails | null
  questions: Question[]
}

/** A form's answers, newest first. */
export async function listAnswers(
  member: Member,
  { formId, search, show, open }: WantedAnswers
): Promise<FoundAnswers> {
  await ownForm(member, formId)
  const words = search?.trim().replaceAll(/[%_\\]/g, "")
  const matches = and(
    eq(formResponse.formId, formId),
    words
      ? exists(
          db
            .select({ found: sql`1` })
            .from(formAnswer)
            .where(and(eq(formAnswer.responseId, formResponse.id), like(formAnswer.words, `%${words}%`)))
        )
      : undefined
  )
  const [rows, found, names, questions] = await Promise.all([
    db.select().from(formResponse).where(matches).orderBy(newestFirst).limit(show),
    db.$count(formResponse, matches),
    linkNames(formId),
    readEveryQuestion(formId)
  ])
  const isMissing = open !== undefined && !rows.some(({ id }) => id === open)
  const missing = isMissing
    ? await db
        .select()
        .from(formResponse)
        .where(and(eq(formResponse.formId, formId), eq(formResponse.id, open)))
    : []
  // The database takes only so many ids at once.
  const pages = await Promise.all(chunk([...rows, ...missing], pageSize).map((page) => withDetails(page, names)))
  const answers = pages.flat()
  const opened = missing.length > 0 ? (answers.pop() ?? null) : null
  return { answers, found, opened, questions }
}

/** Every answer to a form, a page at a time, oldest first. */
export async function* everyAnswer(formId: string): AsyncGenerator<ResponseDetails[]> {
  const names = await linkNames(formId)
  let last = 0
  for (;;) {
    const rows = await db
      .select()
      .from(formResponse)
      .where(and(eq(formResponse.formId, formId), gt(formResponse.number, last)))
      .orderBy(formResponse.number)
      .limit(pageSize)
    if (rows.length === 0) {
      return
    }
    last = rows.at(-1)!.number
    yield await withDetails(rows, names)
  }
}

/** A form's newest answer, which is a better example of its thank-you page than one that's made up. */
export async function newestAnswer(member: Member, formId: string): Promise<ResponseDetails | null> {
  await ownForm(member, formId)
  const rows = await db.select().from(formResponse).where(eq(formResponse.formId, formId)).orderBy(newestFirst).limit(1)
  const [newest] = await withDetails(rows, new Map())
  return newest ?? null
}

/** The photo that each of these answers is told apart by, for those that are still there and have one. */
export async function photosOf(responseIds: readonly string[]): Promise<Map<string, string>> {
  const found = await Promise.all(
    chunk([...responseIds], pageSize).map(async (ids) =>
      withDetails(await db.select().from(formResponse).where(inArray(formResponse.id, ids)), new Map())
    )
  )
  return new Map(
    found.flat().flatMap(({ id, summary, files }) => {
      const url = summary.photo && files[summary.photo]?.url
      return url ? [[id, url] as const] : []
    })
  )
}

/** An answer on the home page, with the form it's for. */
export interface LatestAnswer extends Pick<ResponseDetails, "id" | "number" | "createdAt" | "changedAt" | "summary"> {
  formId: string
  formName: string
  photoUrl: string | null
}

/** The organization's latest answers, to any of its forms. */
export async function latestAnswers(orgId: string, limit: number): Promise<LatestAnswer[]> {
  const rows = await db
    .select({ response: formResponse })
    .from(formResponse)
    .innerJoin(form, eq(form.id, formResponse.formId))
    .where(eq(form.orgId, orgId))
    .orderBy(desc(formResponse.createdAt))
    .limit(limit)
  const formOf = new Map(rows.map(({ response }) => [response.id, response.formId]))
  const details = await withDetails(
    rows.map(({ response }) => response),
    new Map()
  )
  return details.map(({ id, number, createdAt, changedAt, summary, content, files }) => ({
    id,
    number,
    createdAt,
    changedAt,
    summary,
    formId: formOf.get(id)!,
    formName: content.name,
    photoUrl: (summary.photo && files[summary.photo]?.url) || null
  }))
}

/** Deletes one answer. Its photos and private link go right after. */
export async function deleteAnswer(member: Member, formId: string, responseId: string): Promise<void> {
  const { orgId } = await ownForm(member, formId)
  const [row] = await db
    .select()
    .from(formResponse)
    .where(and(eq(formResponse.id, responseId), eq(formResponse.formId, formId)))
  const [answer] = row ? await withDetails([row], new Map()) : []
  if (!row || !answer) {
    // A teammate deleted it already.
    return
  }
  const { content, answers, number } = answer
  await app.emit(
    "response.deleted",
    { orgId, form: { id: formId, name: content.name }, response: sentResponse(row, content, answers), number },
    {
      batch: [db.delete(formResponse).where(and(eq(formResponse.id, responseId), eq(formResponse.formId, formId)))],
      actor: member,
      waitUntil
    }
  )
}

/** Someone's own answer, opened with their private link. */
export interface OwnAnswer extends Pick<
  ResponseDetails,
  "id" | "number" | "createdAt" | "changedAt" | "content" | "answers" | "files"
> {
  formId: string
  /** The end of the short link it came by. */
  via: string | null
  /** Whether it can be changed now: while the form is open, unless the team turned that off. */
  canChange: boolean
  isOpen: boolean
}

/** Reads an answer for whoever has its private link, or `null` for anyone else. */
export async function readOwnAnswer(responseId: string, request: Request): Promise<OwnAnswer | null> {
  const ref = { subjectType: responseType, subjectId: responseId }
  const actor: Actor | null = await identity.getActor(request)
  const { shares } = await app.subjects.getVisitor(ref, { actor, request })
  if (shares.length === 0) {
    return null
  }
  const [row] = await db
    .select({ response: formResponse, form, published: formVersion.content })
    .from(formResponse)
    .innerJoin(form, eq(form.id, formResponse.formId))
    .innerJoin(formVersion, eq(formVersion.id, form.versionId))
    .where(eq(formResponse.id, responseId))
  const [details] = row ? await withDetails([row.response], new Map()) : []
  if (!row || !details) {
    return null
  }
  const { id, number, createdAt, changedAt, content, answers, files } = details
  const isOpen = row.form.status === "open"
  return {
    id,
    number,
    createdAt,
    changedAt,
    content,
    answers,
    files,
    formId: row.form.id,
    via: row.response.via,
    isOpen,
    canChange: isOpen && row.published.thanks.allowsChanges
  }
}

export type ChangeResult =
  | { state: "changed" }
  | { state: "closed" }
  | { state: "wrong"; problems: Record<string, string> }

const sameValues = (one: readonly string[], other: readonly string[]) =>
  one.length === other.length && one.every((value, at) => value === other[at])

/** Saves what someone changed in their own answer, and keeps what it was for the team. */
export async function changeAnswer(responseId: string, values: AnswerValues, request: Request): Promise<ChangeResult> {
  const own = await readOwnAnswer(responseId, request)
  if (!own) {
    throw new Refused("This link doesn’t open this answer anymore.")
  }
  if (!own.canChange) {
    return { state: "closed" }
  }
  const questions = readyQuestions(own.content)
  const given = (id: string) => (own.answers[id] ?? []).map(({ value }) => value)
  const changed = questions.filter(({ id }) => !sameValues(given(id), values[id] ?? []))
  const kept = filesIn(questions, values)
  const actor = await identity.getActor(request)
  const added = kept.filter((fileId) => !own.files[fileId])
  const drafts = await readDrafts(actor?.userId, added, request)
  const files = new Map([...Object.entries(own.files), ...drafts])
  const problems = { ...findFileProblems(changed, values, files), ...findProblems(own.content, values) }
  if (Object.keys(problems).length > 0) {
    return { state: "wrong", problems }
  }
  const removed = Object.keys(own.files).filter((fileId) => !kept.includes(fileId))
  if (changed.length === 0) {
    // The page may be sending a change again that was saved without its files.
    await detachAll(responseId, removed)
    await attachDrafts(responseId, actor, drafts)
    return { state: "changed" }
  }
  const { formId } = own
  const [owner] = await db.select({ orgId: form.orgId }).from(form).where(eq(form.id, formId))
  const changedAt = new Date()
  const isOpen = db
    .select({ found: sql`1` })
    .from(form)
    .where(and(eq(form.id, formId), eq(form.status, "open")))
  const ids = changed.map(({ id }) => id)
  const rows = toRows({ id: responseId, formId }, changed, values, files)
  const isSaved = await app.emit(
    "response.updated",
    {
      orgId: owner!.orgId,
      form: { id: formId, name: own.content.name },
      response: sentResponse(
        own,
        { questions },
        {
          ...own.answers,
          ...Object.fromEntries(ids.map((questionId) => [questionId, []])),
          ...answersIn(rows)
        }
      )
    },
    {
      batch: [
        db
          .update(formResponse)
          .set({ changedAt })
          .where(and(eq(formResponse.id, responseId), exists(isOpen))),
        db.delete(formAnswer).where(and(eq(formAnswer.responseId, responseId), isAmong(formAnswer.questionId, ids))),
        ...rows.map((row) => db.insert(formAnswer).values(row)),
        ...ids.map((questionId) =>
          db.insert(formAnswerChange).values({
            id: crypto.randomUUID(),
            responseId,
            questionId,
            before: joinWords(own.answers[questionId]),
            changedAt
          })
        )
      ],
      author: null,
      waitUntil
    }
  )
  if (!isSaved) {
    return { state: "closed" }
  }
  await detachAll(responseId, removed)
  await attachDrafts(responseId, actor, drafts)
  return { state: "changed" }
}
