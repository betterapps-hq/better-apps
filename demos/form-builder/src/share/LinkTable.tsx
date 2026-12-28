import { Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@buildkitgg/shadcn"
import { CopyIcon, GlobeIcon } from "lucide-react"
import { copyText } from "../lib/copyText"
import { linkRowId, type LinkActions } from "./linkActions"
import { LinkMenu } from "./LinkMenu"
import { LinkPicture } from "./LinkPicture"
import type { FormLink } from "./useFormLinks"

interface LinkTableProps extends LinkActions {
  links: readonly FormLink[]
  /** How many answers came by each, by its code, and how many by the form's address. */
  answers: { byLink: Readonly<Record<string, number>>; direct: number }
  /** The one whose poster shows. */
  shownId: string | undefined
  /** The one made just now. */
  madeId: string | null
}

/** A form's short links with what each brought. Pressing one shows its poster. */
export function LinkTable({ links, answers: { byLink, direct }, shownId, madeId, ...actions }: LinkTableProps) {
  return (
    <div className="card link-table">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Link</TableHead>
            <TableCell />
            <TableHead scope="col" className="is-number">
              Opened
            </TableHead>
            <TableHead scope="col" className="is-number">
              Answers
            </TableHead>
            <TableCell />
          </TableRow>
        </TableHeader>
        <TableBody>
          {links.map((link) => (
            <LinkRow
              key={link.id}
              link={link}
              answers={byLink[link.code] ?? 0}
              isShown={link.id === shownId}
              isMade={link.id === madeId}
              {...actions}
            />
          ))}
          <TableRow>
            <TableHead scope="row">
              <span className="link-name">
                <span className="tile">
                  <GlobeIcon />
                </span>
                <span>
                  <strong>The address itself</strong>
                  <span className="muted small">Opened without a short link</span>
                </span>
              </span>
            </TableHead>
            <TableCell />
            <TableCell />
            <TableCell className="is-number">
              <strong>{direct.toLocaleString("en-US")}</strong>
            </TableCell>
            <TableCell />
          </TableRow>
        </TableBody>
      </Table>
    </div>
  )
}

interface LinkRowProps extends LinkActions {
  link: FormLink
  answers: number
  isShown: boolean
  isMade: boolean
}

function LinkRow({ link, answers, isShown, isMade, ...actions }: LinkRowProps) {
  const { notes, address, url, isOn, opened } = link
  return (
    <TableRow id={linkRowId(link.id)} className={`${isShown ? "is-shown" : ""} ${isOn ? "" : "is-off"}`}>
      <TableHead scope="row">
        <span className="link-name">
          <span className="tile">
            <LinkPicture link={link} />
          </span>
          <span>
            <button
              type="button"
              className="link-pick"
              aria-pressed={isShown}
              aria-label={`Show the poster for “${notes.name}”`}
              onClick={() => actions.onShowPoster(link)}
            >
              {notes.name}
            </button>
            <span className="muted small">{address}</span>
          </span>
        </span>
      </TableHead>
      <TableCell className="link-tools">
        {isOn ? (
          <span>
            {isMade && <span className="pill has-dot is-good">Ready</span>}
            <Button
              variant={isMade ? "default" : "ghost"}
              size="sm"
              className={isMade ? "" : "button-quiet"}
              aria-label={`Copy ${address}`}
              onClick={() => void copyText(url, "Link")}
            >
              <CopyIcon />
              Copy
            </Button>
          </span>
        ) : (
          <span>
            <span className="pill has-dot">Off</span>
            <Button
              variant="ghost"
              size="sm"
              className="button-pen"
              aria-label={`Turn on “${notes.name}”`}
              onClick={() => actions.onTurnOn(link)}
            >
              Turn on
            </Button>
          </span>
        )}
      </TableCell>
      <TableCell className="is-number">{opened.toLocaleString("en-US")}</TableCell>
      <TableCell className="is-number">
        <strong>{answers.toLocaleString("en-US")}</strong>
      </TableCell>
      <TableCell className="link-more">
        <LinkMenu link={link} {...actions} />
      </TableCell>
    </TableRow>
  )
}
