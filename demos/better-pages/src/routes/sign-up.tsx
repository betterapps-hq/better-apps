import { useForm } from "@tanstack/react-form"
import { createFileRoute, Link, redirect } from "@tanstack/react-router"
import { hosted } from "../hosting"
import { getAccount } from "../session/account.functions"
import { authRequest } from "../session/authRequest"
import { EmailField } from "../session/EmailField"
import { EntryForm } from "../session/EntryForm"
import { EntryFrame } from "../session/EntryFrame"
import { failureOf } from "../session/failureOf"
import { NameField } from "../session/NameField"
import { NewPasswordField } from "../session/NewPasswordField"
import { sitePath } from "../session/sitePath"
import { SubmitButton } from "../session/SubmitButton"

export const Route = createFileRoute("/sign-up")({
  validateSearch: (search: Record<string, unknown>): { redirect?: string | undefined } => ({
    redirect: sitePath(search.redirect)
  }),
  loaderDeps: ({ search }) => ({ returnTo: search.redirect ?? "/" }),
  loader: async ({ deps }) => {
    if (hosted) {
      throw redirect({ to: "/sign-in", search: { redirect: deps.returnTo } })
    }
    const account = await getAccount()
    if (account && !account.isGuest) {
      throw redirect({ href: deps.returnTo })
    }
    return { ...deps, isGuest: account !== null }
  },
  head: () => ({ meta: [{ title: "Create an account | Better Pages" }] }),
  component: SignUp
})

function SignUp() {
  const { returnTo, isGuest } = Route.useLoaderData()
  const form = useForm({
    defaultValues: { name: "", email: "", password: "" },
    validators: { onSubmitAsync: ({ value }) => failureOf(() => authRequest("sign-up/email", value)) },
    onSubmit: () => window.location.assign(returnTo)
  })
  return (
    <EntryFrame
      title="Create your account"
      about={
        isGuest ? "You keep the spaces you’re in, on every device." : "Start a space, and invite people with a link."
      }
    >
      <EntryForm form={form}>
        <NameField form={form} />
        <EmailField form={form} />
        <NewPasswordField form={form} label="Password" />
        <SubmitButton form={form} busy="Creating your account…">
          Create account
        </SubmitButton>
        <p className="entry-switch">
          Have an account?{" "}
          <Link to="/sign-in" search={{ redirect: returnTo === "/" ? undefined : returnTo }} className="text-link">
            Sign in
          </Link>
        </p>
      </EntryForm>
    </EntryFrame>
  )
}
