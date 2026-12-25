import { Alert, AlertDescription, AlertTitle } from "@buildkitgg/shadcn"
import type { LucideIcon } from "lucide-react"
import type { ReactNode } from "react"

interface NoticeProps {
  icon: LucideIcon
  title: string
  about: string
  /** What to do about it. */
  children?: ReactNode
}

/** Something a guest should know about their booking. */
export function Notice({ icon: Icon, title, about, children }: NoticeProps) {
  return (
    <Alert className="notice">
      <Icon />
      <AlertTitle>
        <h2>{title}</h2>
      </AlertTitle>
      <AlertDescription>
        <p>{about}</p>
        {children && <div className="row row-wrap">{children}</div>}
      </AlertDescription>
    </Alert>
  )
}
