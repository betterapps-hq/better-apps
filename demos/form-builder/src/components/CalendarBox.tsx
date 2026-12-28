import type { ComponentProps, Ref } from "react"

interface CalendarBoxProps extends ComponentProps<"div"> {
  rootRef?: Ref<HTMLDivElement>
}

/**
 * The box around a calendar. shadcn's is another component each time it's drawn, so every day would become a new button
 * while someone is pressing one, and their day wouldn't be picked.
 */
export function CalendarBox({ rootRef, ...props }: CalendarBoxProps) {
  return <div ref={rootRef} data-slot="calendar" {...props} />
}
