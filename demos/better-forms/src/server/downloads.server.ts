import type { AnswerItem } from "../answers/answerValues"
import { csvStart, toCsvRow } from "../answers/csv"
import { datesIn } from "../lib/dates"
import type { Question } from "../questions/question"
import { readFile } from "./files.server"
import { ownForm, Refused } from "./forms.server"
import { readMember, type Member } from "./member.server"
import { everyAnswer, readEveryQuestion, type ResponseDetails } from "./responses.server"
import { requestTimeZone } from "./timeZone.server"
import { toStream } from "./toStream"
import { zip, type ZipFile } from "./zip.server"

/** A name that every computer takes for a file. */
const fileName = (name: string) =>
  name
    .replaceAll(/[\\/:*?"<>|\p{Cc}]/gu, " ")
    .replaceAll(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "Untitled"

const download = (body: ReadableStream, name: string, contentType: string) =>
  new Response(body, {
    headers: {
      "content-type": contentType,
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      "cache-control": "no-store"
    }
  })

/**
 * Rating numbers and dates go in as a spreadsheet reads them, and the rest in the words people see. `asked` is the
 * question as it was when they answered.
 */
const toCell = (asked: Question | undefined, items: readonly AnswerItem[] = []) =>
  items.map(({ value, words }) => (asked?.kind === "rating" || asked?.kind === "date" ? value : words)).join("; ")

async function* csvParts(formId: string, timeZone: string): AsyncGenerator<Uint8Array> {
  const encoder = new TextEncoder()
  const dates = datesIn(timeZone)
  const questions = await readEveryQuestion(formId)
  const heading = ["Number", "Sent", "Changed", ...questions.map(({ title }) => title), "Came from"]
  yield encoder.encode(csvStart + toCsvRow(heading))
  for await (const answers of everyAnswer(formId)) {
    const rows = answers.map(({ number, createdAt, changedAt, content, answers: given, from }) =>
      toCsvRow([
        String(number),
        dates.sortable(createdAt),
        changedAt ? dates.sortable(changedAt) : "",
        ...questions.map(({ id }) =>
          toCell(
            content.questions.find((asked) => asked.id === id),
            given[id]
          )
        ),
        from ?? "The form’s address"
      ])
    )
    yield encoder.encode(rows.join(""))
  }
}

/** The photos on some answers, each with a name that says whose it is, such as "38 My gran's toaster.jpg". */
function photosOf({ number, summary, files, createdAt }: ResponseDetails): ZipFile[] {
  const photos = Object.values(files).filter(({ contentType }) => contentType.startsWith("image/"))
  return photos.map((photo, at) => {
    const ending = /\.[a-z0-9]{1,8}$/i.exec(photo.name)?.[0] ?? ""
    const which = at === 0 ? "" : ` ${at + 1}`
    return {
      name: `${number} ${fileName(summary.title)}${which}${ending}`,
      modifiedAt: createdAt,
      read: () => readFile(photo)
    }
  })
}

async function readPhotos(formId: string): Promise<ZipFile[]> {
  const photos: ZipFile[] = []
  for await (const answers of everyAnswer(formId)) {
    photos.push(...answers.flatMap(photosOf))
  }
  return photos
}

/** Every answer as a spreadsheet file, one column for each question. */
const toSpreadsheet = async (formId: string, name: string) =>
  download(toStream(csvParts(formId, requestTimeZone())), `${name} answers.csv`, "text/csv; charset=utf-8")

/** Every photo in one zip file. */
const toPhotos = async (formId: string, name: string) =>
  download(zip(await readPhotos(formId)), `${name} photos.zip`, "application/zip")

type Download = (formId: string, name: string) => Promise<Response>

/** Answers a link to a download, for the people whose form it is. */
const forMembers =
  (make: Download) =>
  async (request: Request, formId: string): Promise<Response> => {
    const member: Member | null = await readMember(request)
    if (!member) {
      return new Response("Sign in to download this.", { status: 401 })
    }
    try {
      const { draft } = await ownForm(member, formId)
      return await make(formId, fileName(draft.name))
    } catch (error) {
      if (error instanceof Refused) {
        return new Response(error.message, { status: 404 })
      }
      throw error
    }
  }

export const downloadSpreadsheet = forMembers(toSpreadsheet)
export const downloadPhotos = forMembers(toPhotos)
