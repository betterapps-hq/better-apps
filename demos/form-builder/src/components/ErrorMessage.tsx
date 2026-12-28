import { Button } from "@buildkitgg/shadcn"
import { useRouter, type ErrorComponentProps } from "@tanstack/react-router"
import { useEffect } from "react"

/** What shows when a page can't load. */
export function ErrorMessage({ error, reset }: ErrorComponentProps) {
  const router = useRouter()
  useEffect(() => {
    console.error(error)
  }, [error])
  return (
    <main id="main" className="message-page">
      <div className="nothing" role="alert">
        <h1 className="page-title">This page didn’t load</h1>
        <p>Check your connection and try again.</p>
        <Button
          onClick={() => {
            reset()
            void router.invalidate()
          }}
        >
          Try again
        </Button>
      </div>
    </main>
  )
}
