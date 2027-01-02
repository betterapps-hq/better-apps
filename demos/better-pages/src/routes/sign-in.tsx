import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { useForm } from "@tanstack/react-form"
import { createFileRoute, Link, redirect } from "@tanstack/react-router"
import { z } from "zod"
import { hosted } from "../hosting"
import { getAccount } from "../session/account.functions"
import { authRequest } from "../session/authRequest"
import { DemoAccounts } from "../session/DemoAccounts"
import { getDemoAccounts } from "../session/demoAccounts.functions"
import { EmailField } from "../session/EmailField"
import { EntryForm } from "../session/EntryForm"
import { EntryFrame } from "../session/EntryFrame"
import { failureOf } from "../session/failureOf"
import { sitePath } from "../session/sitePath"
import { SubmitButton } from "../session/SubmitButton"

export const Route = createFileRoute("/sign-in")({
  validateSearch: (search: Record<string, unknown>): { redirect?: string | undefined } => ({
    redirect: sitePath(search.redirect)
  }),
  loaderDeps: ({ search }) => ({ returnTo: search.redirect ?? "/" }),
  loader: async ({ deps }) => {
    // Someone with an account who's signed in has nothing to do here. A guest can still sign in to theirs.
    const account = await getAccount()
    if (account && !account.isGuest) {
      throw redirect({ href: deps.returnTo })
    }
    return { ...deps, demo: await getDemoAccounts() }
  },
  head: () => ({ meta: [{ title: "Sign in | Better Pages" }] }),
  component: SignIn
})

function SignIn() {
  const { returnTo, demo } = Route.useLoaderData()
  const form = useForm({
    defaultValues: { email: "", password: "" },
    validators: { onSubmitAsync: ({ value }) => failureOf(() => authRequest("sign-in/email", value)) },
    // A full load, so nothing loaded for a visitor stays in the browser.
    onSubmit: () => window.location.assign(returnTo)
  })

  return (
    <EntryFrame
      title="Write it together"
      about="Everyone on the same page at once. You see every word as it’s written."
    >
      <EntryForm form={form}>
        <EmailField form={form} />
        <div className="with-aside">
          <InputField
            form={form}
            name="password"
            label="Password"
            type="password"
            autoComplete="current-password"
            required
            validators={{ onSubmit: z.string().min(1, "Enter your password.") }}
          />
          {!hosted && (
            <Link to="/forgot-password" className="text-link">
              Forgot password?
            </Link>
          )}
        </div>
        <SubmitButton form={form} busy="Signing in…">
          Sign in
        </SubmitButton>
        {!hosted && (
          <p className="entry-switch">
            New here?{" "}
            <Link to="/sign-up" search={{ redirect: returnTo === "/" ? undefined : returnTo }} className="text-link">
              Create an account
            </Link>
          </p>
        )}
      </EntryForm>
      {demo && <DemoAccounts {...demo} form={form} />}
    </EntryFrame>
  )
}
