import { CalendarDayButton, Calendar as ShadcnCalendar } from "@buildkitgg/shadcn"
import { useEffect, useRef, type ComponentProps, type Ref } from "react"

interface CalendarBoxProps extends ComponentProps<"div"> {
  rootRef?: Ref<HTMLDivElement>
}

function CalendarBox({ rootRef, ...props }: CalendarBoxProps) {
  return <div ref={rootRef} data-slot="calendar" {...props} />
}

/** shadcn's day button, which doesn't take the focus when the arrow keys move to its day. */
function CalendarDay(props: ComponentProps<typeof CalendarDayButton>) {
  const button = useRef<HTMLButtonElement>(null)
  const isFocusedDay = props.modifiers.focused
  useEffect(() => {
    if (isFocusedDay) {
      button.current?.focus()
    }
  }, [isFocusedDay])
  // The calendar's types leave out `ref`, but the button gets it with the other props.
  const buttonProps = { ...props, ref: button }
  return <CalendarDayButton {...buttonProps} />
}

const parts = { Root: CalendarBox, DayButton: CalendarDay }

/**
 * shadcn's calendar, with a box and days that stay. Its own are other components each time it's drawn, so picking a day
 * would replace every button in it, and the picked one would lose the focus.
 */
export function Calendar(props: ComponentProps<typeof ShadcnCalendar>) {
  return <ShadcnCalendar components={parts} {...props} />
}
