import type { PublicForm } from "../server/publicForm.server"
import { DonePage } from "./DonePage"

/** A form that doesn't take answers now, in the team's own words. */
export function ClosedPage({ form }: { form: PublicForm }) {
  const { content, brand, closedWords } = form
  return (
    <DonePage
      form={{ ...form, content: { ...content, description: "" } }}
      isNews={false}
      isInk
      title="This form is closed"
      message={closedWords}
    >
      <section className="ticket paper closed-card">
        <h3>Already sent an answer?</h3>
        <p className="muted">{brand.name} has it. Closing the form didn’t change it.</p>
      </section>
    </DonePage>
  )
}
