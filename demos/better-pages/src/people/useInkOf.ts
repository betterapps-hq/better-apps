import { use } from "react"
import { InkContext } from "./InkContext"
import { inkAt, type Ink } from "./inks"

/** Finds the color someone writes in. Whoever just joined isn't in the list yet, and gets the next one in it. */
export function useInkOf(): (userId: string | null) => Ink {
  const inks = use(InkContext)
  return (userId) => inks.get(userId ?? "") ?? inkAt(inks.size)
}
