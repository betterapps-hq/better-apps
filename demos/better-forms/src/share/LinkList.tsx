import { ChevronRightIcon, GlobeIcon } from "lucide-react"
import { linkRowId } from "./linkActions"
import { LinkPicture } from "./LinkPicture"
import type { FormLink } from "./useFormLinks"

interface LinkListProps {
  links: readonly FormLink[]
  answers: { byLink: Readonly<Record<string, number>>; direct: number }
  onOpen: (link: FormLink) => void
}

/** A form's short links on a phone. Each opens a sheet with everything about it. */
export function LinkList({ links, answers: { byLink, direct }, onOpen }: LinkListProps) {
  return (
    <ul className="card link-list">
      {links.map((link) => {
        const { id, code, notes, address, isOn, opened } = link
        return (
          <li key={id} id={linkRowId(id)} className={isOn ? "" : "is-off"}>
            <button type="button" className="link-line" onClick={() => onOpen(link)}>
              <LinkPicture link={link} className="icon" />
              <span className="grow">
                <strong className="one-line">{notes.name}</strong>
                <span className="muted small one-line">{isOn ? address : "Off"}</span>
              </span>
              <span className="link-amounts">
                <span>
                  <strong>{byLink[code] ?? 0}</strong> <span className="muted small">answers</span>
                </span>
                <span className="muted small">{opened} opened</span>
              </span>
              <ChevronRightIcon className="icon" />
            </button>
          </li>
        )
      })}
      <li>
        <div className="link-line">
          <GlobeIcon className="icon" />
          <span className="grow">
            <strong className="one-line">The address itself</strong>
            <span className="muted small one-line">Opened without a short link</span>
          </span>
          <span className="link-amounts">
            <span>
              <strong>{direct}</strong> <span className="muted small">answers</span>
            </span>
          </span>
        </div>
      </li>
    </ul>
  )
}
