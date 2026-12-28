import { formAnswer, formResponse } from "@schema"
import { and, count, db, desc, eq, gte } from "void/db"
import type { Question } from "../questions/question"
import { filesOf, type ShownFile } from "./files.server"
import { ownForm } from "./forms.server"
import { isAmong } from "./isAmong"
import { linkNames } from "./links.server"
import type { Member } from "./member.server"
import { responseType } from "./recordTypes"
import { readEveryQuestion } from "./responses.server"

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

const countedKinds = new Set<Question["kind"]>(["oneChoice", "severalChoices", "dropdown", "rating", "agreement"])

/** How many photos the page shows. All of them are in the download. */
const shownPhotos = 40

const isPhoto = ({ kind, accepts }: Question) => kind === "file" && accepts === "photos"

const idsOf = (questions: readonly Question[]) => questions.map(({ id }) => id)

export async function readCharts(member: Member, formId: string, since: Date): Promise<ChartData> {
  await ownForm(member, formId)
  const asked = await readEveryQuestion(formId)
  const questions = asked.filter(({ kind }) => countedKinds.has(kind))
  const isPhotoAnswer = and(eq(formAnswer.formId, formId), isAmong(formAnswer.questionId, idsOf(asked.filter(isPhoto))))
  const [arrivals, counted, sources, names, newest, allPhotos] = await Promise.all([
    db
      .select({ createdAt: formResponse.createdAt })
      .from(formResponse)
      .where(and(eq(formResponse.formId, formId), gte(formResponse.createdAt, since))),
    db
      .select({ questionId: formAnswer.questionId, value: formAnswer.value, answers: count() })
      .from(formAnswer)
      .where(and(eq(formAnswer.formId, formId), isAmong(formAnswer.questionId, idsOf(questions))))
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
