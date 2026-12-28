import { UnlinkIcon } from "lucide-react"
import { createElement } from "react"
import { linkIcon } from "./linkIcon"
import type { FormLink } from "./useFormLinks"

type LinkPictureProps = { link: Pick<FormLink, "notes" | "isOn">; className?: string }

/** A short link's picture, from the place it's shared. One that's off has a broken chain. */
export function LinkPicture({ link: { notes, isOn }, className }: LinkPictureProps) {
  return createElement(isOn ? linkIcon(notes.name) : UnlinkIcon, { className })
}
