import { Link } from "lucide-react"
import { useState } from "react"
import { useRecently } from "../use-recently"

/** Milliseconds the button says what happened. */
const answerMs = 2000

const words = { ready: "Copy link", copied: "Link copied", failed: "Couldn’t copy. Try again" }

/** Copies the letter's address without who this page is for, so whoever opens it is someone else. */
export function CopyLinkButton() {
  const [result, setResult] = useState({ is: "ready" as keyof typeof words, times: 0 })
  const isNew = useRecently(`${result.times}`, answerMs) && result.times > 0
  const label = words[isNew ? result.is : "ready"]

  const copy = async () => {
    const { origin, pathname } = window.location
    let is: keyof typeof words = "copied"
    try {
      await navigator.clipboard.writeText(`${origin}${pathname}`)
    } catch {
      is = "failed"
    }
    setResult(({ times }) => ({ is, times: times + 1 }))
  }

  return (
    <button type="button" className="copy-link" onClick={copy}>
      <Link className="on-phone" size={20} aria-hidden />
      <span className="copy-link-label" aria-live="polite">
        {label}
      </span>
    </button>
  )
}
