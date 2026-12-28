import { MessagesSquareIcon, PencilIcon } from "lucide-react"
import type { ReactNode } from "react"
import { BrandMark } from "../components/BrandMark"
import radio from "../demo/photos/radio.webp"

interface StartFrameProps {
  title: string
  about?: ReactNode
  children: ReactNode
}

/** Around the pages for getting in: what Better Forms does on one side, and what to fill in on the other. */
export function StartFrame({ title, about, children }: StartFrameProps) {
  return (
    <div className="start">
      <div className="start-stage">
        <p className="start-name">
          <BrandMark isOnColor />
          Better Forms
        </p>
        <p className="start-claim">One answer. Everyone who needs it sees it.</p>
        <div className="start-pad" aria-hidden="true">
          <div className="start-slip is-pink">
            <MessagesSquareIcon className="icon" />
            Your whole team sees it
          </div>
          <div className="start-slip is-yellow">
            <PencilIcon className="icon" />
            Whoever answered can change it
          </div>
          <div className="ticket paper start-ticket">
            <div className="ticket-top">
              <span className="ticket-number">No. 35</span>
              What’s broken?
            </div>
            <img src={radio} alt="" />
            <div className="start-answer">
              <span className="ticket-title">Kitchen radio</span>
              <span className="in-pen">Hums, but no stations.</span>
              <span className="muted small">Jonah Reed, yesterday at 8:31 PM</span>
            </div>
          </div>
        </div>
      </div>
      <main id="main" className="start-main" tabIndex={-1}>
        <div className="start-form">
          <div className="stack gap-2">
            <h1 className="page-title">{title}</h1>
            {about && <p className="muted">{about}</p>}
          </div>
          {children}
        </div>
      </main>
    </div>
  )
}
