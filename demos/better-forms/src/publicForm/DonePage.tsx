import { useEffect, useRef, type ReactNode } from "react"
import type { PublicForm } from "../server/publicForm.server"
import { DoneWords } from "./DoneWords"
import { FormPage } from "./FormPage"

interface DonePageProps {
  form: Pick<PublicForm, "content" | "coverUrl" | "brand">
  title: string
  message?: string
  /** Whether the message is the page's main one. */
  isInk?: boolean
  isSlim?: boolean
  /** Whether it took the place of the sheet, so the page starts again at its title. */
  isNews?: boolean
  children?: ReactNode
}

/** A form's page once there's nothing left to fill in. */
export function DonePage({ form, title, message, isInk, isSlim, isNews = true, children }: DonePageProps) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (isNews) {
      window.scrollTo({ top: 0 })
      box.current?.querySelector("h2")?.focus({ preventScroll: true })
    }
  }, [isNews])
  return (
    <FormPage content={form.content} coverUrl={form.coverUrl} brand={form.brand} isSlim={isSlim}>
      <div className="form-done" ref={box}>
        <DoneWords title={title} message={message} isInk={isInk} />
        {children}
      </div>
    </FormPage>
  )
}
