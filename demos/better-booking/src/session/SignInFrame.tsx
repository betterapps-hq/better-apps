import { Card, CardContent, CardDescription, CardHeader } from "@buildkitgg/shadcn"
import type { ReactNode } from "react"
import { BrandMark } from "../components/BrandMark"

interface SignInFrameProps {
  title: string
  about: string
  children: ReactNode
  /** What goes under the card. */
  below?: ReactNode
}

/** The screen that signing in and signing up have to themselves. */
export function SignInFrame({ title, about, children, below }: SignInFrameProps) {
  return (
    <main id="main" tabIndex={-1} className="sign-in">
      <div>
        <p className="sign-in-brand">
          <BrandMark size="sm" />
          Better Booking
        </p>
        <Card>
          <CardHeader>
            <h1>{title}</h1>
            <CardDescription>{about}</CardDescription>
          </CardHeader>
          <CardContent>{children}</CardContent>
        </Card>
        {below}
      </div>
    </main>
  )
}
