import { buttonVariants } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { DownloadIcon } from "lucide-react"
import { count } from "../lib/words"
import type { AnswerPhoto } from "../server/charts.server"

interface PhotoStageProps {
  formId: string
  /** The newest ones. */
  photos: readonly AnswerPhoto[]
  /** How many there are in all. */
  all: number
}

/** The photos people sent, each leading to its answer. */
export function PhotoStage({ formId, photos, all }: PhotoStageProps) {
  return (
    <aside className="side-stage" aria-labelledby="photos">
      <header className="answer-bar">
        <h2 id="photos" className="stage-heading grow">
          {count(all, "photo")}
        </h2>
        <a className={buttonVariants({ className: "button-on-stage" })} href={`/forms/${formId}/photos.zip`} download>
          <DownloadIcon />
          Download all
        </a>
      </header>
      <ul className="photo-grid">
        {photos.map(({ id, url, responseId, number }) => (
          <li key={id}>
            <Link from="/forms/$formId/answers" to="." search={{ answer: responseId }}>
              <img src={url} alt={`From answer ${number}`} loading="lazy" />
            </Link>
          </li>
        ))}
      </ul>
      {photos.length < all && (
        <p className="photo-note">These are the newest {photos.length}. The download has all of them.</p>
      )}
    </aside>
  )
}
