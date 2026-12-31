import { Button } from "@buildkitgg/shadcn"
import { mostShown, step } from "./howMany"

interface MoreAnswersProps {
  shown: number
  found: number
  /** How many a press shows. Without it, the page has as many as it takes. */
  next: number | undefined
  onMore: (next: number) => void
}

/** What's under a list of answers when it doesn't have them all. */
export function MoreAnswers({ shown, found, next, onMore }: MoreAnswersProps) {
  if (shown >= found) {
    return null
  }
  return next ? (
    <Button variant="outline" className="button-line more-answers" onClick={() => onMore(next)}>
      Show {Math.min(step, found - shown)} more
    </Button>
  ) : (
    <p className="muted no-more-answers">
      These are the newest {mostShown.toLocaleString("en-US")}. To see an older one, search for it or download the
      spreadsheet.
    </p>
  )
}
