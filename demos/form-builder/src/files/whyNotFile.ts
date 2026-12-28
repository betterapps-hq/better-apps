import type { UploadItem } from "@uploadcn/core"
import { mostFiles } from "../answers/whyNotAnswer"
import { fileSize } from "../lib/words"

interface FileRules {
  /** The largest file it takes, in bytes. */
  maxSize: number
  /** What to say about a file of another kind. */
  wrongType: string
}

/** Why a file isn't added, in the app's words, or `null` while it's fine. */
export function whyNotFile(
  item: Pick<UploadItem, "issues" | "error" | "size">,
  { maxSize, wrongType }: FileRules
): string | null {
  const [issue] = item.issues
  switch (issue?.code) {
    case undefined: {
      return item.error ? "It didn’t go through. Check your connection, and try again." : null
    }
    case "file-too-large": {
      return `This one is ${fileSize(item.size)}. Choose one under ${fileSize(maxSize)}.`
    }
    case "file-invalid-type": {
      return wrongType
    }
    case "too-many-files": {
      return `You can add up to ${mostFiles} files.`
    }
    case "duplicate": {
      return "This one is there already."
    }
    default: {
      return "This one can’t be read. Choose another."
    }
  }
}
