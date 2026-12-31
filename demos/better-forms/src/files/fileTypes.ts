import type { Question } from "../questions/question"

const documents = [
  "application/pdf",
  "text/plain",
  "text/csv",
  "application/rtf",
  "application/msword",
  "application/vnd.ms-excel",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.oasis.opendocument.spreadsheet"
]

/** The types of files a question takes, or `undefined` for any. */
export const fileTypes: Record<Question["accepts"], readonly string[] | undefined> = {
  photos: ["image/*"],
  documents,
  anything: undefined
}

/** What people read when a file isn't of a kind that a question takes. */
export const wrongType: Record<Question["accepts"], string> = {
  photos: "This one isn’t a photo. Choose a photo.",
  documents: "Choose a document, such as a PDF.",
  anything: "This one can’t be added. Choose another."
}

/** What a browser says of a file whose type it doesn't know, such as a document on a computer without its app. */
const unknownType = "application/octet-stream"

/** Whether a file that arrived is of a kind that a question takes. */
export function takesFile({ accepts }: Pick<Question, "accepts">, contentType: string): boolean {
  switch (accepts) {
    case "photos": {
      return contentType.startsWith("image/")
    }
    case "documents": {
      return contentType === unknownType || documents.includes(contentType)
    }
    case "anything": {
      return true
    }
  }
}
