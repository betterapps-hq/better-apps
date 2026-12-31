import { createFileRoute, Link, redirect } from "@tanstack/react-router"
import { useState } from "react"
import { getFreeZone } from "../organization/organization.functions"
import { OrganizationForm } from "../organization/OrganizationForm"
import { getViewer } from "../session/viewer.functions"
import { AccountFields } from "../start/AccountFields"
import { StartFrame } from "../start/StartFrame"

export const Route = createFileRoute("/sign-up")({
  loader: async () => {
    const [viewer, freeZone] = await Promise.all([getViewer(), getFreeZone()])
    if (viewer?.organization) {
      throw redirect({ to: "/" })
    }
    return { hasAccount: viewer !== null, freeZone }
  },
  head: () => ({ meta: [{ title: "Create an account | Better Forms" }] }),
  component: SignUp
})

/** Two steps: an account, and then whose forms they are. */
function SignUp() {
  const loaded = Route.useLoaderData()
  const [hasAccount, setHasAccount] = useState(loaded.hasAccount)

  if (hasAccount) {
    return (
      <StartFrame
        title="Who are your forms from?"
        about="People see this name on every form. You can invite your team next."
      >
        <OrganizationForm freeZone={loaded.freeZone} action="Start" busy="Getting it ready" />
      </StartFrame>
    )
  }
  return (
    <StartFrame title="Create an account" about="It’s free. People who answer your forms never need one.">
      <AccountFields
        action="Create account"
        busy="Creating your account"
        by="By creating one"
        onMade={async () => setHasAccount(true)}
      />
      <p className="muted">
        Already have one?{" "}
        <Link to="/sign-in" className="text-link">
          Sign in
        </Link>
      </p>
    </StartFrame>
  )
}
