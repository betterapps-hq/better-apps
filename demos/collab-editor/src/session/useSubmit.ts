import { useState, type FormEvent } from "react"

/** Runs a form's request, and keeps the reason it failed, or goes where it leads. */
export function useSubmit() {
  const [error, setError] = useState<string | null>(null)
  const [isBusy, setBusy] = useState(false)

  /** `request` gives back why it failed, or `null`. `then` runs when it worked, and the form stays busy after it. */
  async function submit(request: () => Promise<string | null>, then: () => void) {
    if (isBusy) {
      return
    }
    setBusy(true)
    setError(null)
    const failure = await request().catch((problem: unknown) => {
      console.error(problem)
      return "That didn’t go through. Check your connection and try again."
    })
    if (failure) {
      setError(failure)
      setBusy(false)
      return
    }
    then()
  }

  /** Handles a form's own submit with it. */
  const onSubmit = (request: () => Promise<string | null>, then: () => void) => (event: FormEvent) => {
    event.preventDefault()
    void submit(request, then)
  }

  return { error, isBusy, submit, onSubmit }
}
