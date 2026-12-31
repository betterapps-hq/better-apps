import { FieldGroup } from "@buildkitgg/shadcn"
import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { createFileRoute, Link, redirect } from "@tanstack/react-router"
import { checkEmail, checkGiven } from "../fields/checks"
import { useAppForm } from "../fields/useAppForm"
import { useAction } from "../lib/useAction"
import { authClient } from "../session/authClient"
import { sitePath } from "../session/sitePath"
import { getDemoAccounts, getViewer } from "../session/viewer.functions"
import { DemoAccounts } from "../start/DemoAccounts"
import { StartFrame } from "../start/StartFrame"

export const Route = createFileRoute("/sign-in")({
  validateSearch: (search: Record<string, unknown>): { redirect?: string | undefined } => ({
    redirect: sitePath(search.redirect)
  }),
  loaderDeps: ({ search }) => ({ returnTo: search.redirect ?? "/" }),
  loader: async ({ deps }) => {
    // Someone who's signed in already has nothing to do here.
    if (await getViewer()) {
      throw redirect({ href: deps.returnTo })
    }
    return { ...deps, demo: await getDemoAccounts() }
  },
  head: () => ({ meta: [{ title: "Sign in | Better Forms" }] }),
  component: SignIn
})

function SignIn() {
  const { returnTo, demo } = Route.useLoaderData()
  const { writeError, run } = useAction()

  async function signIn(account: { email: string; password: string }) {
    if (await run(() => authClient.signIn.email(account))) {
      // A full load, so nothing loaded for a visitor stays in the browser.
      window.location.assign(returnTo)
    }
  }

  const form = useAppForm({
    defaultValues: { email: "", password: "" },
    onSubmit: ({ value }) => signIn(value)
  })

  return (
    <StartFrame title="Sign in">
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <InputField
              form={form}
              name="email"
              label="Email"
              type="email"
              autoComplete="username"
              validators={{ onSubmit: checkGiven("Enter your email.", checkEmail) }}
            />
            <form.AppField name="password" validators={{ onSubmit: checkGiven("Enter your password.") }}>
              {(field) => <field.PasswordField label="Password" autoComplete="current-password" />}
            </form.AppField>
            <form.Refusal error={writeError} />
            <form.Submit busy="Signing in" className="button-wide button-big">
              Sign in
            </form.Submit>
          </FieldGroup>
        </form.Form>
      </form.AppForm>
      <p className="muted">
        New here?{" "}
        <Link to="/sign-up" className="text-link">
          Create an account
        </Link>
      </p>
      {demo && (
        <DemoAccounts people={demo.people} onSignIn={(email) => void signIn({ email, password: demo.password })} />
      )}
    </StartFrame>
  )
}
