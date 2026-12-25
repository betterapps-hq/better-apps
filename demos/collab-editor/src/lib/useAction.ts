import { toast } from "@buildkitgg/shadcn"
import { useRouter } from "@tanstack/react-router"
import { useState } from "react"
import { alerts } from "../ui"
import type { Outcome } from "./outcome"

interface ActionOptions {
  /** What to say once it's done, such as "Changes saved". */
  done?: string
  /** Takes the reason it was refused, for forms that show it. Everywhere else it's an alert over the page. */
  onRefused?: (message: string) => void
}

/** Runs a change, says how it went, and loads the page again. Gives back what it made, or `null` when it failed. */
export function useAction() {
  const router = useRouter()
  const [isBusy, setBusy] = useState(false)

  async function run<Value>(change: () => Promise<Outcome<Value>>, { done, onRefused }: ActionOptions = {}) {
    if (isBusy) {
      return null
    }
    setBusy(true)
    alerts.dismiss("change")
    let outcome: Outcome<Value>
    try {
      outcome = await change()
    } catch (error) {
      console.error(error)
      outcome = { ok: false, message: "That didn’t go through. Check your connection and try again." }
    }
    if (outcome.ok) {
      await router.invalidate({ sync: true })
      if (done) {
        toast.add({ type: "success", title: done, timeout: 4000 })
      }
    } else if (onRefused) {
      onRefused(outcome.message)
    } else {
      alerts.error({ id: "change", title: outcome.message })
    }
    setBusy(false)
    return outcome.ok ? { value: outcome.value } : null
  }

  return { isBusy, run }
}
