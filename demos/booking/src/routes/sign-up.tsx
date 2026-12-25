import { FieldGroup } from "@buildkitgg/shadcn"
import { createFileRoute, Link, redirect } from "@tanstack/react-router"
import { useState } from "react"
import { useAppForm } from "../forms/useAppForm"
import { useAction } from "../lib/useAction"
import { authClient } from "../session/authClient"
import { createOrganization } from "../session/createOrganization"
import { SignInFrame } from "../session/SignInFrame"
import { getViewer } from "../session/viewer.functions"

export const Route = createFileRoute("/sign-up")({
  loader: async () => {
    const viewer = await getViewer()
    if (viewer?.organization) {
      throw redirect({ to: "/" })
    }
    return { hasAccount: viewer !== null }
  },
  head: () => ({ meta: [{ title: "Sign up | Better Booking" }] }),
  component: SignUp
})

function SignUp() {
  const loaded = Route.useLoaderData()
  const [hasAccount, setHasAccount] = useState(loaded.hasAccount)
  const { writeError, run } = useAction()
  const form = useAppForm({
    defaultValues: { name: "", email: "", password: "", organization: "" },
    onSubmit: async ({ value: { organization, ...account } }) => {
      // Trying again after the organization was refused doesn't make a second account.
      if (!hasAccount) {
        if (!(await run(() => authClient.signUp.email(account)))) {
          return
        }
        setHasAccount(true)
      }
      if (await run(() => createOrganization(organization))) {
        window.location.assign("/")
      }
    }
  })

  return (
    <SignInFrame
      title={hasAccount ? "Name your organization" : "Create your account"}
      about="Take bookings for lessons, calls and classes."
    >
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            {!hasAccount && (
              <>
                <form.AppField name="name">
                  {({ Text }) => <Text label="Your name" autoComplete="name" required />}
                </form.AppField>
                <form.AppField name="email">
                  {({ Text }) => (
                    <Text label="Email" type="email" autoComplete="username" placeholder="you@example.com" required />
                  )}
                </form.AppField>
                <form.AppField name="password">
                  {({ Text }) => (
                    <Text
                      label="Password"
                      type="password"
                      autoComplete="new-password"
                      minLength={8}
                      hint="At least 8 characters."
                      required
                    />
                  )}
                </form.AppField>
              </>
            )}
            <form.AppField name="organization">
              {({ Text }) => (
                <Text
                  label="Organization name"
                  autoComplete="organization"
                  hint="People see it on your booking pages."
                  maxLength={80}
                  required
                />
              )}
            </form.AppField>
            <form.Refusal error={writeError} />
            <div className="stack gap-3">
              <form.Submit busy="Creating">{hasAccount ? "Create organization" : "Create account"}</form.Submit>
              {!hasAccount && (
                <p className="sign-in-switch">
                  Have an account already?{" "}
                  <Link to="/sign-in" className="text-link">
                    Sign in
                  </Link>
                </p>
              )}
            </div>
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </SignInFrame>
  )
}
