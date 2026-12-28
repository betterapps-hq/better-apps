import { Button } from "@buildkitgg/shadcn"
import { DownloadIcon, PrinterIcon } from "lucide-react"
import type { FormContent } from "../forms/formContent"
import { announce } from "../lib/announce"
import { useViewer } from "../session/useViewer"
import { OpensByDay } from "./OpensByDay"
import { Poster } from "./Poster"
import { posterWords } from "./posterWords"
import { saveQrCode } from "./saveQrCode"
import type { FormLink } from "./useFormLinks"

interface PosterStageProps {
  /** The form as people see it. */
  content: FormContent
  coverUrl: string | null
  /** The link the poster is for. */
  link: FormLink
  /** What stands over it. */
  title: string
  onChangeWords: () => void
}

/** A link's poster, ready to print. A phone has no room for it, and prints it all the same. */
export function PosterStage({ content, coverUrl, link, title, onChangeWords }: PosterStageProps) {
  const { organization } = useViewer()

  async function save() {
    announce(
      (await saveQrCode(link.url, link.notes.name))
        ? "The QR code is in your downloads"
        : "Your browser couldn’t save the QR code"
    )
  }

  return (
    <aside className="side-stage is-only-wide" aria-label="Poster to print">
      <div className="stage-in poster-stage">
        <header>
          <h2 className="stage-heading">{title}</h2>
          <p className="poster-note">
            <span>Ready to print, on Letter or A4</span>
            <button
              type="button"
              className="text-link"
              aria-label="Change the words on the poster"
              onClick={onChangeWords}
            >
              Change the words
            </button>
          </p>
        </header>
        <Poster
          words={posterWords(link.notes, content)}
          color={content.color ?? organization.color}
          coverUrl={coverUrl}
          brand={organization}
          link={link}
        />
        <div className="poster-actions">
          <Button className="button-on-stage is-filled" onClick={() => window.print()}>
            <PrinterIcon />
            Print the poster
          </Button>
          <Button className="button-on-stage" onClick={() => void save()}>
            <DownloadIcon />
            Download the QR code
          </Button>
        </div>
        {link.opened > 0 && (
          <section className="poster-days" aria-labelledby="opened-by-day">
            <p className="poster-note">
              <strong id="opened-by-day">Opened by day</strong>
              <span className="small">Previews in chat apps count too</span>
            </p>
            <OpensByDay link={link} />
          </section>
        )}
      </div>
    </aside>
  )
}
