import { Avatar, AvatarFallback } from "@buildkitgg/shadcn"
import { initials } from "../lib/words"

interface PersonAvatarProps {
  name: string
  size?: 28 | 32 | 40
}

/** Someone's initials. Their name always stands beside it, so assistive technology skips it. */
export function PersonAvatar({ name, size = 32 }: PersonAvatarProps) {
  return (
    <Avatar className={`avatar-${size}`} aria-hidden="true">
      <AvatarFallback>{initials(name)}</AvatarFallback>
    </Avatar>
  )
}
