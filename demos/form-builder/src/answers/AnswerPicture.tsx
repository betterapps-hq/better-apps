import { InboxIcon } from "lucide-react"
import { initials } from "../lib/words"
import { optionIcons } from "../questions/optionIcons"
import type { ResponseDetails } from "../server/responses.server"
import { nameOf } from "./senderOf"

type AnswerPictureProps = { answer: Pick<ResponseDetails, "summary" | "files" | "content" | "answers"> }

/** What an answer is told apart by: its photo, or else what they picked or who sent it. */
export function AnswerPicture({ answer }: AnswerPictureProps) {
  const { summary, files } = answer
  const photo = summary.photo ? files[summary.photo] : undefined
  if (photo) {
    return <img className="answer-picture" src={photo.url} alt="" loading="lazy" />
  }
  const Icon = summary.icon ? optionIcons[summary.icon]?.icon : undefined
  const name = nameOf(answer)
  const sender = name ? initials(name) : <InboxIcon />
  return (
    <span className="answer-picture is-icon" aria-hidden="true">
      {Icon ? <Icon /> : sender}
    </span>
  )
}
