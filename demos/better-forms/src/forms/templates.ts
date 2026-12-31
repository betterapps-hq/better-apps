import { newOption, newQuestion } from "../questions/question"
import { newFormContent, type FormContent } from "./formContent"

/** A form to start from, with a few questions already there. */
export interface Template {
  id: string
  label: string
  about: string
  /** Makes its content, with new ids each time. */
  make: () => FormContent
}

export const templates: readonly Template[] = [
  { id: "blank", label: "Blank", about: "Start from nothing", make: () => newFormContent() },
  {
    id: "sign-up",
    label: "Sign-up",
    about: "Name, email and a time",
    make: () =>
      newFormContent({
        name: "Come and help",
        questions: [
          newQuestion({ title: "Your name", isRequired: true }),
          newQuestion({ kind: "email", title: "Your email", isRequired: true }),
          newQuestion({
            kind: "oneChoice",
            title: "When can you come?",
            isRequired: true,
            options: [newOption("Saturday morning"), newOption("Saturday afternoon")]
          })
        ]
      })
  },
  {
    id: "feedback",
    label: "Feedback",
    about: "How something went",
    make: () =>
      newFormContent({
        name: "How did it go?",
        questions: [
          newQuestion({ kind: "rating", title: "How was it?", isRequired: true }),
          newQuestion({ kind: "longText", title: "What should we do better?" }),
          newQuestion({ kind: "email", title: "Your email", help: "Only if you’d like us to write back." })
        ]
      })
  },
  {
    id: "waitlist",
    label: "Waitlist",
    about: "Tell people when it’s time",
    make: () =>
      newFormContent({
        name: "Be the first to know",
        questions: [
          newQuestion({ kind: "email", title: "Your email", isRequired: true }),
          newQuestion({ kind: "agreement", title: "Tell me when it opens", isRequired: true })
        ]
      })
  }
]
