import { addDays, format, nextSaturday } from "date-fns"
import { newFormContent, type FormContent } from "../forms/formContent"
import { newQuestion, type Question } from "../questions/question"

/** A question whose id says what it is, so the sample answers can name it. */
const ask = (id: string, title: string, question: Partial<Question>): Question =>
  newQuestion({ ...question, id: `q_${id}`, title })

const options = (list: readonly (readonly [id: string, label: string, icon?: string])[]) =>
  list.map(([id, label, icon = null]) => ({ id: `o_${id}`, label, icon }))

/** The sample café's forms. Their repair day is always one of the next Saturdays. */
export function sampleForms(now: Date) {
  const repairDay = nextSaturday(addDays(now, 2))
  const day = (date: Date) => format(date, "MMMM d")
  const saturdays = [repairDay, addDays(repairDay, 35), addDays(repairDay, 63)]

  const broken = newFormContent({
    name: "What’s broken?",
    description: `Bring it on Saturday, ${day(repairDay)}, and we’ll try to fix it together.`,
    questions: [
      ask("thing", "What are you bringing?", { isRequired: true, example: "A toaster, a coat, a radio" }),
      ask("kind", "What kind of thing is it?", {
        kind: "oneChoice",
        options: options([
          ["kitchen", "Kitchen", "kitchen"],
          ["lamp", "Lamp or light", "lamp"],
          ["clothes", "Clothes or toys", "shirt"],
          ["bike", "Bike", "bike"],
          ["other", "Something else", "box"]
        ])
      }),
      ask("wrong", "What’s wrong with it?", { kind: "longText", example: "What does it do, or not do anymore?" }),
      ask("photo", "Add a photo", { kind: "file" }),
      ask("love", "How much do you love it?", { kind: "rating", shape: "hearts" }),
      ask("name", "Your name", { isRequired: true, help: "First and last name" }),
      ask("email", "Your email", { kind: "email", isRequired: true, example: "name@example.com" }),
      ask("news", "Tell me about the next repair day", {
        kind: "agreement",
        help: "About one email a month. Stop whenever you like."
      })
    ],
    thanks: {
      title: "Thank you, {q_name}",
      message: `Bring it to the library on Saturday, ${day(repairDay)}, between 10 AM and 3 PM. Someone will fix it with you.`,
      showsAnswers: true,
      allowsChanges: true
    }
  })

  const volunteer = newFormContent({
    name: "Volunteer on a Saturday",
    description: "Two hours is plenty. We’ll show you how.",
    color: "#0A7053",
    questions: [
      ask("name", "Your name", { isRequired: true }),
      ask("days", "Which Saturdays?", {
        kind: "severalChoices",
        isRequired: true,
        options: options(saturdays.map((date, at) => [`day${at + 1}`, day(date)] as const))
      }),
      ask("skills", "What can you fix?", {
        kind: "severalChoices",
        options: options([
          ["lamps", "Lamps and small electrics"],
          ["clothes", "Clothes and toys"],
          ["tea", "I’ll make the tea"]
        ])
      }),
      ask("email", "Your email", { kind: "email", isRequired: true, example: "name@example.com" })
    ]
  })

  const news = newFormContent({
    name: "Tell me about the next one",
    description: "Leave your address, and you’ll hear when the next repair day is.",
    color: "#8A3FC4",
    questions: [
      ask("name", "Your name", { isRequired: true }),
      ask("email", "Your email", { kind: "email", isRequired: true, example: "name@example.com" })
    ]
  })

  const visit = newFormContent({
    name: "How did it go?",
    description: "Two minutes, and the next repair day gets better.",
    color: "#A34A08",
    questions: [
      ask("fixed", "Did we fix it?", {
        kind: "oneChoice",
        options: options([
          ["yes", "Yes, it works again"],
          ["partly", "Partly"],
          ["no", "Not this time"]
        ])
      }),
      ask("visit", "How was your visit?", { kind: "rating", shape: "stars" }),
      ask("more", "Anything else?", { kind: "longText" })
    ]
  })

  const borrow = newFormContent({
    name: "Borrow a tool",
    description: "Take it home for a week. It’s free.",
    color: "#0D6A84",
    questions: [
      ask("tool", "What do you need?", { isRequired: true, example: "A drill, a soldering iron" }),
      ask("from", "From which day?", { kind: "date", isRequired: true }),
      ask("until", "Until which day?", { kind: "date", isRequired: true })
    ]
  })

  return { broken, volunteer, news, visit, borrow }
}

/** What the team changed in the first form and hasn't published. */
export const withChanges = (content: FormContent): FormContent => ({
  ...content,
  questions: content.questions.map((question) =>
    question.id === "q_love" ? { ...question, help: "1 is just a thing. 5 is I’d be lost without it." } : question
  ),
  thanks: {
    ...content.thanks,
    message: content.thanks.message.replace(
      "Someone will fix it with you.",
      "Bring its plug or charger too, and someone will fix it with you."
    )
  }
})

/** The form of the second sample organization. */
export const choirForm = () =>
  newFormContent({
    name: "Come and sing",
    description: "Thursdays at 7 PM, in the old boathouse.",
    sendLabel: "Save me a place",
    questions: [
      ask("name", "Your name", { isRequired: true }),
      ask("email", "Your email", { kind: "email", isRequired: true, example: "name@example.com" }),
      ask("voice", "Do you know your voice?", {
        kind: "dropdown",
        options: options([
          ["high", "High"],
          ["middle", "In the middle"],
          ["low", "Low"],
          ["unsure", "Not yet"]
        ])
      })
    ],
    thanks: {
      title: "See you on Thursday, {q_name}",
      message: "We’ll keep a place for you by the piano.",
      showsAnswers: true,
      allowsChanges: true
    }
  })
