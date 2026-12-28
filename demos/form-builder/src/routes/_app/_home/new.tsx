import { createFileRoute } from "@tanstack/react-router"
import { CopyIcon } from "lucide-react"
import { FormIcon } from "../../../components/FormIcon"
import { TemplateSheet } from "../../../forms/TemplateSheet"
import { useNewForm } from "../../../forms/useNewForm"
import { getHome } from "../../../home/home.functions"

export const Route = createFileRoute("/_app/_home/new")({
  loader: () => getHome(),
  head: () => ({ meta: [{ title: "New form | Better Forms" }] }),
  component: NewForm
})

function NewForm() {
  const { forms } = Route.useLoaderData()
  const { templates, start, duplicate } = useNewForm()
  return (
    <main id="main" className="new-form" tabIndex={-1}>
      <div className="stack gap-1">
        <h1>What do you want to ask?</h1>
        <p className="page-about">Start with a few questions already there. You can change every one of them.</p>
      </div>
      <ul className="new-templates">
        {templates.map((template) => (
          <li key={template.id}>
            <TemplateSheet {...template} onPick={() => void start(template.content)} />
          </li>
        ))}
      </ul>
      {forms.length > 0 && (
        <section className="stack gap-3" aria-labelledby="duplicate">
          <h2 id="duplicate" className="new-duplicate">
            Or duplicate one you have
          </h2>
          <ul className="new-forms">
            {forms.map(({ id, name, color }) => (
              <li key={id}>
                <button type="button" className="card new-copy" onClick={() => void duplicate(id)}>
                  <FormIcon color={color} />
                  <span className="grow">{name || "Untitled form"}</span>
                  <CopyIcon className="icon muted only-phone" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  )
}
