import type { CSSProperties } from "react"
import { inkVariable } from "../editor/freshInk"
import type { Someone } from "./person"
import { useInkOf } from "./useInkOf"

/** The colors new words start in, by the number Yjs gives what each person writes. */
export function useWriterInks(people: readonly Someone[]): CSSProperties {
  const inkOf = useInkOf()
  return Object.fromEntries(
    people.flatMap(({ userId, metadata }) =>
      typeof metadata?.writer === "number" ? [[inkVariable(metadata.writer), `var(--${inkOf(userId)})`]] : []
    )
  ) as CSSProperties
}
