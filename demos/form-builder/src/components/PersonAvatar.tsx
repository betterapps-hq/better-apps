import { initials } from "../lib/words"

/** Someone's initials. Their name always stands beside it, so assistive technology skips it. */
export function PersonAvatar({ name }: { name: string }) {
  return (
    <span className="avatar" aria-hidden="true">
      {initials(name)}
    </span>
  )
}
