import { FieldGroup } from "@buildkitgg/shadcn"
import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { createFileRoute, Link, redirect } from "@tanstack/react-router"
import { checkEmail, checkGiven } from "../forms/checks"
import { useAppForm } from "../forms/useAppForm"
import { useAction } from "../lib/useAction"
import { authClient } from "../session/authClient"
import { DemoAccounts } from "../session/DemoAccounts"
import { SignInFrame } from "../session/SignInFrame"
import { sitePath } from "../session/sitePath"
import { getDemoAccounts, getViewer } from "../session/viewer.functions"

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
  head: () => ({ meta: [{ title: "Sign in | Better Booking" }] }),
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
    <SignInFrame
      title="Sign in to your account"
      about="Manage your calendar, bookings and classes."
      below={
        demo && (
          <DemoAccounts people={demo.people} onSignIn={(email) => void signIn({ email, password: demo.password })} />
        )
      }
    >
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <InputField
              form={form}
              name="email"
              label="Email"
              type="email"
              autoComplete="username"
              placeholder="you@example.com"
              required
              validators={{ onSubmit: checkGiven("Enter your email.", checkEmail) }}
            />
            <InputField
              form={form}
              name="password"
              label="Password"
              type="password"
              autoComplete="current-password"
              required
              validators={{ onSubmit: checkGiven("Enter your password.") }}
            />
            <form.Refusal error={writeError} />
            <div className="stack gap-3">
              <form.Submit busy="Signing in">Sign in</form.Submit>
              <p className="sign-in-switch">
                Don’t have an account?{" "}
                <Link to="/sign-up" className="text-link">
                  Sign up
                </Link>
              </p>
            </div>
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </SignInFrame>
  )
}
