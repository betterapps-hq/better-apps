import { useNavigate } from "@tanstack/react-router"
import { PencilIcon } from "lucide-react"
import { useState } from "react"
import { flushSync } from "react-dom"
import { useFormDraft } from "../editor/useFormDraft"
import type { FormContent } from "../forms/formContent"
import { shownAddress } from "../lib/addresses"
import { useDates } from "../lib/useDates"
import { AddressPanel } from "./AddressPanel"
import { CodeScreen } from "./CodeScreen"
import { FirstLinks } from "./FirstLinks"
import { isPrinted } from "./linkIcon"
import { LinkSheet } from "./LinkSheet"
import { NewLinkDialog } from "./NewLinkDialog"
import { PosterStage } from "./PosterStage"
import { posterWords } from "./posterWords"
import { PosterWordsDialog } from "./PosterWordsDialog"
import { RenameLinkDialog } from "./RenameLinkDialog"
import { ShortLinks } from "./ShortLinks"
import { TakingAnswers } from "./TakingAnswers"
import { useFormLinks, type FormLink } from "./useFormLinks"
import { useTurnLink } from "./useTurnLink"

interface SharePageProps {
  /** The form as people see it, and where. */
  content: FormContent
  url: string
  slug: string
  /** Where short links open. */
  linksOrigin: string
  /** How many answers came by each short link, by its code, and how many by the form's address. */
  answers: { byLink: Readonly<Record<string, number>>; direct: number }
  isNew: boolean
}

type Open = { what: "new" | "code" } | { what: "sheet" | "rename" | "words" | "linkCode"; linkId: string }

/** Everything about getting a form to people: its address, short links, poster, and closing it. */
export function SharePage({ content, url, slug, linksOrigin, answers, isNew }: SharePageProps) {
  const { form, changes } = useFormDraft()
  const navigate = useNavigate()
  const dates = useDates()
  const found = useFormLinks(form.id)
  const { links, client } = found
  const { turnOff, turnOn } = useTurnLink(client)
  const [open, setOpen] = useState<Open | null>(null)
  const [pickedId, setPickedId] = useState<string | null>(null)
  const [madeId, setMadeId] = useState<string | null>(null)

  const shown = links.find(({ id }) => id === pickedId) ?? links.find(({ notes }) => isPrinted(notes.name)) ?? links[0]
  const opened = open && "linkId" in open ? links.find(({ id }) => id === open.linkId) : undefined
  const coverUrl = (content.coverFileId && form.covers[content.coverFileId]) || null
  const close = () => setOpen(null)
  const answersOf = ({ code }: FormLink) => answers.byLink[code] ?? 0

  function showPoster({ id }: FormLink) {
    setPickedId(id)
    setMadeId(null)
  }

  function takeMade(linkId: string) {
    setPickedId(linkId)
    setMadeId(linkId)
    if (isNew) {
      void navigate({ to: "/forms/$formId/share", params: { formId: form.id }, search: {}, replace: true })
    }
  }

  function print(link: FormLink) {
    // The page has to have this link's poster before the browser draws it on paper.
    flushSync(() => {
      setPickedId(link.id)
      close()
    })
    window.print()
  }

  return (
    <main id="main" className="sides share-page">
      <div className="side-work share-work">
        {changes.length > 0 && form.publishedAt && (
          <p className="waiting-note">
            <PencilIcon className="icon" />
            {changes.length === 1 ? "1 change isn’t" : `${changes.length} changes aren’t`} published. People still see
            the form from {dates.day(form.publishedAt)}.
          </p>
        )}
        <AddressPanel
          formId={form.id}
          name={content.name}
          slug={slug}
          url={url}
          isNew={isNew}
          onShowCode={() => setOpen({ what: "code" })}
        />
        {isNew ? (
          <FirstLinks link={links[0]} onNew={() => setOpen({ what: "new" })} />
        ) : (
          <ShortLinks
            found={found}
            answers={answers}
            shownId={shown?.id}
            madeId={madeId}
            onNew={() => setOpen({ what: "new" })}
            onOpen={(linkId) => setOpen({ what: "sheet", linkId })}
            onRename={({ id }) => setOpen({ what: "rename", linkId: id })}
            onShowPoster={showPoster}
            onTurnOff={(link) => void turnOff(link, answersOf(link))}
            onTurnOn={(link) => void turnOn(link)}
          />
        )}
        <TakingAnswers form={form} name={content.name} />
      </div>
      {shown ? (
        <PosterStage
          content={content}
          coverUrl={coverUrl}
          link={shown}
          title={isNew ? "Poster" : shown.notes.name}
          onChangeWords={() => setOpen({ what: "words", linkId: shown.id })}
        />
      ) : (
        <div className="side-stage is-only-wide" />
      )}
      {open?.what === "new" && (
        <NewLinkDialog formId={form.id} linksOrigin={linksOrigin} client={client} onMade={takeMade} onClose={close} />
      )}
      {open?.what === "code" && (
        <CodeScreen title={content.name} link={links[0] ?? { url, address: shownAddress(url) }} onClose={close} />
      )}
      {opened && open?.what === "linkCode" && <CodeScreen title={content.name} link={opened} onClose={close} />}
      {opened && open?.what === "rename" && <RenameLinkDialog link={opened} client={client} onClose={close} />}
      {opened && open?.what === "words" && (
        <PosterWordsDialog link={opened} words={posterWords(opened.notes, content)} client={client} onClose={close} />
      )}
      {opened && open?.what === "sheet" && (
        <LinkSheet
          link={opened}
          answers={answersOf(opened)}
          formName={content.name}
          onShowCode={() => setOpen({ what: "linkCode", linkId: opened.id })}
          onPrint={() => print(opened)}
          onRename={() => setOpen({ what: "rename", linkId: opened.id })}
          onTurnOff={() => {
            close()
            void turnOff(opened, answersOf(opened))
          }}
          onTurnOn={() => void turnOn(opened)}
          onClose={close}
        />
      )}
    </main>
  )
}
