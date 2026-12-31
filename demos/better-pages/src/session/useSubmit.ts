import { useState } from "react"
import { failureOf } from "./failureOf"

/** Runs a button's request, and keeps the reason it failed, or goes where it leads. */
export function useSubmit() {
  const [error, setError] = useState<string | null>(null)
  const [isBusy, setBusy] = useState(false)

  /** `request` gives back why it failed, or `null`. `then` runs when it worked, and the button stays busy after it. */
  async function submit(request: () => Promise<string | null>, then: () => void) {
    if (isBusy) {
      return
    }
    setBusy(true)
    setError(null)
    const failure = await failureOf(request)
    if (failure) {
      setError(failure)
      setBusy(false)
      return
    }
    then()
  }

  return { error, isBusy, submit }
}
