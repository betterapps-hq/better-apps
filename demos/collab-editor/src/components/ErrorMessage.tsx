import { Button, Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@buildkitgg/shadcn"
import { useRouter, type ErrorComponentProps } from "@tanstack/react-router"
import { useEffect } from "react"

/** What shows when a screen can't load. */
export function ErrorMessage({ error, reset }: ErrorComponentProps) {
  const router = useRouter()
  useEffect(() => {
    console.error(error)
  }, [error])
  return (
    <Empty role="alert" className="whole-screen">
      <EmptyHeader>
        <EmptyTitle>This didn’t load</EmptyTitle>
        <EmptyDescription>Check your connection and try again.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button
          onClick={() => {
            reset()
            void router.invalidate()
          }}
        >
          Try again
        </Button>
      </EmptyContent>
    </Empty>
  )
}
