import { ChevronRightIcon, MessagesSquareIcon, PencilIcon } from "lucide-react"
import { MiniForm } from "../components/MiniForm"
import { useNewForm } from "../forms/useNewForm"
import { useViewer } from "../session/useViewer"

/** The home page before there's a form: a way to make the first one, and what an answer to it looks like. */
export function FirstVisit() {
  const { templates, start } = useNewForm()
  return (
    <div className="sides">
      <main id="main" className="side-work first-visit" tabIndex={-1}>
        <h1>Ask your first question</h1>
        <p className="page-about">Make a form in a minute or two, share its link, and every answer lands here.</p>
        <ul className="first-templates">
          {templates.map(({ id, label, about, content }) => (
            <li key={id}>
              <button type="button" className="card first-template" onClick={() => void start(content)}>
                <span className="first-template-picture">
                  <MiniForm
                    name={label}
                    color={null}
                    coverUrl={null}
                    questions={id === "blank" ? [] : content.questions}
                  />
                </span>
                <span className="stack grow">
                  <strong>{label}</strong>
                  <span className="muted small">{about}</span>
                </span>
                <ChevronRightIcon className="icon muted" />
              </button>
            </li>
          ))}
        </ul>
      </main>
      <div className="side-stage is-only-wide first-stage" aria-hidden="true">
        <SamplePad />
      </div>
    </div>
  )
}

const voices = ["Soprano", "Alto", "Tenor", "Bass"]

/** A form nobody has answered, drawn on the pad. */
function SamplePad() {
  const { organization } = useViewer()
  return (
    <div className="sample-pad">
      <div className="start-slip is-pink">
        <MessagesSquareIcon className="icon" />
        Your whole team sees it
      </div>
      <div className="start-slip is-yellow">
        <PencilIcon className="icon" />
        Whoever answered can change it
      </div>
      <div className="ticket paper">
        <div className="ticket-top">
          <span className="ticket-number">No. 1</span>
          <span className="one-line">{organization.name}</span>
        </div>
        <div className="sample-questions">
          <strong className="sample-title">Come and sing with us</strong>
          <span className="sample-line">Your name</span>
          <span className="sample-line">Your email</span>
          <span>Which voice do you sing?</span>
          <span className="sample-voices">
            {voices.map((voice) => (
              <span key={voice}>{voice}</span>
            ))}
          </span>
          <span className="sample-line">What would you love to sing?</span>
        </div>
      </div>
    </div>
  )
}
