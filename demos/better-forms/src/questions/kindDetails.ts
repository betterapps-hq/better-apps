import {
  AlignLeftIcon,
  CalendarIcon,
  CameraIcon,
  ChevronsUpDownIcon,
  CircleDotIcon,
  HashIcon,
  HeartIcon,
  ListChecksIcon,
  MailIcon,
  PaperclipIcon,
  SquareCheckIcon,
  StarIcon,
  TypeIcon,
  UserIcon,
  type LucideIcon
} from "lucide-react"
import { asksName, hasOptions, type Question, type QuestionKind } from "./question"

const details: Record<QuestionKind, { label: string; icon: LucideIcon }> = {
  shortText: { label: "Short text", icon: TypeIcon },
  longText: { label: "Long text", icon: AlignLeftIcon },
  email: { label: "Email", icon: MailIcon },
  number: { label: "Number", icon: HashIcon },
  date: { label: "Date", icon: CalendarIcon },
  oneChoice: { label: "One choice", icon: CircleDotIcon },
  severalChoices: { label: "Several choices", icon: ListChecksIcon },
  dropdown: { label: "Dropdown", icon: ChevronsUpDownIcon },
  rating: { label: "Rating", icon: StarIcon },
  file: { label: "File", icon: PaperclipIcon },
  agreement: { label: "Agreement", icon: SquareCheckIcon }
}

/** What a kind is called, and its picture. */
export const kindDetails = (kind: QuestionKind) => details[kind]

/** The picture for one question, which can say more than its kind's, such as a heart for a rating in hearts. */
export function questionIcon(question: Question): LucideIcon {
  if (question.kind === "rating" && question.shape === "hearts") {
    return HeartIcon
  }
  if (question.kind === "file" && question.accepts === "photos") {
    return CameraIcon
  }
  return asksName(question) ? UserIcon : details[question.kind].icon
}

/** A question's kind in words, such as "One choice, 5 options". */
export function describeKind({ kind, options }: Question): string {
  const { label } = details[kind]
  const count = options.filter((option) => option.label.trim()).length
  return hasOptions(kind) ? `${label}, ${count} ${count === 1 ? "option" : "options"}` : label
}
