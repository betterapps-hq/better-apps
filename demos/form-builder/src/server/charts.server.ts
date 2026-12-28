import { formAnswer, formResponse } from "@schema"
import { and, count, db, desc, eq, gte, not, sql, type SQL } from "void/db"
import { everyQuestion } from "../questions/everyQuestion"
import type { Question, QuestionKind } from "../questions/question"
import { filesOf, type ShownFile } from "./files.server"
import { ownForm } from "./forms.server"
import { isAmong } from "./isAmong"
import { linkNames } from "./links.server"
import type { Member } from "./member.server"
import { responseType } from "./recordTypes"
import { readVersions, type AskedVersion } from "./responses.server"

/** A photo with the answer it's on. */
export interface AnswerPhoto extends ShownFile {
  responseId: string
  number: number
}

export interface ChartData {
  /** When each answer of the last two weeks arrived, for the page to put in its own days. */
  arrivals: Date[]
  /** The questions whose answers can be counted. */
  questions: Question[]
  /** How often each thing was answered, by question and then by value. */
  counts: Record<string, Record<string, number>>
  /** Where answers came from, most first. `name` is `null` for the form's own address. */
  sources: { name: string | null; answers: number }[]
  /** The newest photos. */
  photos: AnswerPhoto[]
  /** How many photos there are in all. */
  allPhotos: number
}

/** The kinds with a chart. Kinds with the same one count together, since a question can change from one to another. */
const chartOf: Partial<Record<QuestionKind, "choices" | "ratings" | "agreements">> = {
  oneChoice: "choices",
  severalChoices: "choices",
  dropdown: "choices",
  rating: "ratings",
  agreement: "agreements"
}

/** How many photos the page shows. All of them are in the download. */
const shownPhotos = 40

const isPhoto = ({ kind, accepts }: Question) => kind === "file" && accepts === "photos"

/**
 * The answers to some questions. It leaves out the ones from when a question asked for something else, so the 5 that
 * someone typed as a number doesn't become five stars.
 */
function answersTo(
  formId: string,
  questions: readonly Question[],
  versions: readonly AskedVersion[],
  isSame: (then: Question, now: Question) => boolean
): SQL | undefined {
  const asked = new Map(questions.map((question) => [question.id, question]))
  const others = versions.flatMap(({ id, questions: then }) =>
    then.flatMap((question) => {
      const now = asked.get(question.id)
      return now && !isSame(question, now) ? [`${id}/${question.id}`] : []
    })
  )
  const version = sql`(select ${formResponse.versionId} from ${formResponse} where ${formResponse.id} = ${formAnswer.responseId})`
  return and(
    eq(formAnswer.formId, formId),
    isAmong(formAnswer.questionId, [...asked.keys()]),
    // Hardly any question changes kind, so most forms can do without looking up each answer's version.
    others.length > 0 ? not(isAmong(sql`${version} || '/' || ${formAnswer.questionId}`, others)) : undefined
  )
}

export async function readCharts(member: Member, formId: string, since: Date): Promise<ChartData> {
  await ownForm(member, formId)
  const versions = await readVersions(formId)
  const asked = everyQuestion(versions)
  const questions = asked.filter(({ kind }) => chartOf[kind])
  const isCounted = answersTo(formId, questions, versions, (then, now) => chartOf[then.kind] === chartOf[now.kind])
  const isPhotoAnswer = answersTo(formId, asked.filter(isPhoto), versions, isPhoto)
  const [arrivals, counted, sources, names, newest, allPhotos] = await Promise.all([
    db
      .select({ createdAt: formResponse.createdAt })
      .from(formResponse)
      .where(and(eq(formResponse.formId, formId), gte(formResponse.createdAt, since))),
    db
      .select({ questionId: formAnswer.questionId, value: formAnswer.value, answers: count() })
      .from(formAnswer)
      .where(isCounted)
      .groupBy(formAnswer.questionId, formAnswer.value),
    db
      .select({ via: formResponse.via, answers: count() })
      .from(formResponse)
      .where(eq(formResponse.formId, formId))
      .groupBy(formResponse.via),
    linkNames(formId),
    db
      .select({ responseId: formAnswer.responseId, number: formResponse.number, fileId: formAnswer.value })
      .from(formAnswer)
      .innerJoin(formResponse, eq(formResponse.id, formAnswer.responseId))
      .where(isPhotoAnswer)
      .orderBy(desc(formResponse.number), formAnswer.position)
      .limit(shownPhotos),
    db.$count(formAnswer, isPhotoAnswer)
  ])
  const counts: ChartData["counts"] = {}
  for (const { questionId, value, answers } of counted) {
    counts[questionId] = { ...counts[questionId], [value]: answers }
  }
  const files = await filesOf(responseType, [...new Set(newest.map(({ responseId }) => responseId))])
  return {
    arrivals: arrivals.map(({ createdAt }) => createdAt),
    questions: questions.filter(({ id }) => counts[id]),
    counts,
    sources: sources
      .map(({ via, answers }) => ({ name: via === null ? null : (names.get(via) ?? via), answers }))
      .toSorted((one, other) => other.answers - one.answers),
    photos: newest.flatMap(({ responseId, number, fileId }) => {
      const file = files.get(responseId)?.find(({ id }) => id === fileId)
      return file ? [{ ...file, responseId, number }] : []
    }),
    allPhotos
  }
}
