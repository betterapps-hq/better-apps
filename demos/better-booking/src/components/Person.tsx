import type { ReactNode } from "react"
import { PersonAvatar } from "./PersonAvatar"

interface PersonProps {
  name: string
  /** Such as their email address. */
  about?: ReactNode
  size?: 28 | 32 | 40
  /** What shows in place of their name, such as a link with it. */
  children?: ReactNode
}

export function Person({ name, about, size, children }: PersonProps) {
  return (
    <div className="person">
      <PersonAvatar name={name} size={size ?? 32} />
      <div>
        <strong>{children ?? name}</strong>
        {about && <p className="muted">{about}</p>}
      </div>
    </div>
  )
}
