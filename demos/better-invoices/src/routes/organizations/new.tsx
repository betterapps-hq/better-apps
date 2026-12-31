import { Button } from "@buildkitgg/shadcn"
import { createFileRoute } from "@tanstack/react-router"
import { NewOrganizationForm } from "../../new-organization-form"
import { toSignIn } from "../../sign-in-redirect"
import { useSwitchOrganization } from "../../use-switch-organization"
import { useViewer } from "../../viewer"

export const Route = createFileRoute("/organizations/new")({
  loader: async ({ parentMatchPromise, location }) => {
    const { loaderData: viewer } = await parentMatchPromise
    if (!viewer) {
      throw toSignIn(location)
    }
  },
  head: () => ({ meta: [{ title: "New organization – Better Invoices" }] }),
  component: NewOrganization
})

/** Where someone who isn't in an organization makes one, or opens another they're in. */
function NewOrganization() {
  const viewer = useViewer()
  const { isSwitching, switchTo } = useSwitchOrganization()
  const others = viewer?.organizations.filter(({ id }) => id !== viewer.organization?.id) ?? []
  return (
    <div className="narrow">
      <div className="page-head">
        <div>
          <h1>New organization</h1>
          <p>Invoices belong to an organization, and everyone in it can work on them.</p>
        </div>
      </div>
      <NewOrganizationForm>{(submit) => <div>{submit}</div>}</NewOrganizationForm>
      {others.length > 0 && (
        <section className="other-organizations" aria-labelledby="others-title">
          <h2 id="others-title">Or open one you’re in</h2>
          <ul>
            {others.map(({ id, name }) => (
              <li key={id}>
                <Button variant="outline" aria-disabled={isSwitching} onClick={() => void switchTo(id)}>
                  {name}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
