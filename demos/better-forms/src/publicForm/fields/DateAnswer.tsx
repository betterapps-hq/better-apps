import { DatePickerField } from "@buildkitgg/shadcn-tanstack-form"
import { format, isThisYear, parseISO } from "date-fns"
import { CalendarIcon } from "lucide-react"
import { answerChecks, given } from "../../answers/formValues"
import { CalendarBox } from "../../components/CalendarBox"
import { askedWith, type QuestionProps } from "./questionProps"

const writeDay = (day: Date) => format(day, isThisYear(day) ? "EEEE, MMMM d" : "EEEE, MMMM d, yyyy")

/** A question that's answered with a day. Days that can't be picked are gray. */
export function DateAnswer({ form, question }: QuestionProps) {
  const { firstDay, lastDay } = question
  return (
    <DatePickerField
      {...askedWith(question)}
      form={form}
      name={`day.${question.id}`}
      validators={answerChecks(question, given.day)}
      placeholder="Choose a day"
      className="date-button"
      icon={<CalendarIcon className="icon" />}
      formatDate={writeDay}
      calendarProps={{
        components: { Root: CalendarBox },
        ...(firstDay ? { defaultMonth: parseISO(firstDay) } : {}),
        disabled: [
          ...(firstDay ? [{ before: parseISO(firstDay) }] : []),
          ...(lastDay ? [{ after: parseISO(lastDay) }] : [])
        ]
      }}
    />
  )
}
