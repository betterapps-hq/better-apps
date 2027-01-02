import { Avatar, AvatarFallback, FieldGroup, FieldSeparator } from "@buildkitgg/shadcn"
import { Form, FormError, InputField } from "@buildkitgg/shadcn-tanstack-form"
import { useForm, useStore } from "@tanstack/react-form"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { ChevronRightIcon } from "lucide-react"
import { z } from "zod"
import { initials } from "../app-shell"
import { BrandMark } from "../brand-mark"
import { demoPassword, demoUsers } from "../demo-users"
import { isHosted } from "../deployment-mode"
import { leaveFor } from "../leave-for"
import { SignInPicture } from "../sign-in-picture"
import { SubmitButton } from "../submit-button"

/**
 * A path on this site to return to after signing in, or `undefined` for anything that would leave it, such as
 * `//evil.example` or `/\evil.example`, which browsers read as other sites.
 */
function sitePath(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.startsWith("/")) {
    return undefined
  }
  const base = "http://site.invalid"
  try {
    const url = new URL(value, base)
    // `/.//evil.example` is on this site, but the path left of it leads to another. Coming back to this page would never
    // end.
    const isPage = url.origin === base && !url.pathname.startsWith("//") && url.pathname !== "/sign-in"
    return isPage ? `${url.pathname}${url.search}${url.hash}` : undefined
  } catch {
    return undefined
  }
}

export const Route = createFileRoute("/sign-in")({
  validateSearch: (search: Record<string, unknown>): { redirect?: string | undefined } => ({
    redirect: sitePath(search.redirect)
  }),
  loaderDeps: ({ search }) => ({ returnTo: search.redirect ?? "/invoices" }),
  // Someone who's signed in already has nothing to do here.
  loader: async ({ parentMatchPromise, deps }) => {
    const { loaderData: viewer } = await parentMatchPromise
    if (viewer) {
      throw redirect({ href: deps.returnTo })
    }
    return deps
  },
  head: () => ({ meta: [{ title: "Sign in – Better Invoices" }] }),
  component: SignIn
})

interface ErrorBody {
  message?: string
}

/**
 * Signs in through Better Auth's route, and returns the reason when it fails: beside the password when the two don't
 * match, and otherwise about the whole form.
 */
async function signIn(email: string, password: string) {
  const response = await fetch("/api/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password })
  }).catch(() => null)
  if (!response) {
    return "You couldn’t be signed in. Check your connection and try again."
  }
  if (response.ok) {
    return null
  }
  const body = (await response.json().catch(() => ({}))) as ErrorBody
  const message = body.message ?? "You couldn’t be signed in."
  return response.status === 401 ? { fields: { password: message } } : message
}

function SignIn() {
  const { returnTo } = Route.useLoaderData()
  const isForInvoice = /^\/invoices\/[^/?#]/.test(returnTo)
  const form = useForm({
    defaultValues: { email: "", password: "" },
    validators: { onSubmitAsync: async ({ value }) => signIn(value.email, value.password) },
    onSubmit: async () => leaveFor(returnTo)
  })
  /** Who's being signed in. */
  const busy = useStore(form.store, ({ isSubmitting, values }) => (isSubmitting ? values.email : null))

  return (
    <div className="sign-in">
      <div className="sign-in-form">
        <header>
          <BrandMark />
          <h1>Sign in to Better Invoices</h1>
          {isForInvoice && <p className="muted">Only people in the invoice’s organization can open it.</p>}
        </header>
        <Form form={form} id={form.formId} method="post">
          <FieldGroup>
            <InputField
              form={form}
              name="email"
              label="Email"
              type="email"
              autoComplete="username"
              required
              validators={{
                onSubmit: z
                  .string()
                  .min(1, "Enter your email.")
                  .pipe(z.email("Enter an email address, such as alex@example.com."))
              }}
            />
            <InputField
              form={form}
              name="password"
              label="Password"
              type="password"
              autoComplete="current-password"
              required
              validators={{ onSubmit: z.string().min(1, "Enter your password.") }}
            />
            <FormError form={form} />
            <SubmitButton form={form} busy="Signing in">
              Sign in
            </SubmitButton>
          </FieldGroup>
        </Form>
        {!isHosted(import.meta.env.MODE) && (
          <section aria-labelledby="demo-title">
            <FieldSeparator>
              <h2 id="demo-title">Or try it as</h2>
            </FieldSeparator>
            <ul>
              {demoUsers.map((person) => (
                <li key={person.email}>
                  {/* Fills in the form and sends it. */}
                  <button
                    type="submit"
                    form={form.formId}
                    className="demo-person"
                    aria-disabled={busy !== null}
                    onClick={(event) => {
                      if (busy !== null) {
                        event.preventDefault()
                        return
                      }
                      form.setFieldValue("email", person.email)
                      form.setFieldValue("password", demoPassword)
                    }}
                  >
                    <Avatar aria-hidden="true">
                      <AvatarFallback>{initials(person.name)}</AvatarFallback>
                    </Avatar>
                    <span>
                      <strong>
                        <span className="visually-hidden">Sign in as </span>
                        {person.name}
                      </strong>
                      <span className="muted">{busy === person.email ? "Signing in" : person.part}</span>
                    </span>
                    <ChevronRightIcon aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            <p className="muted">
              Sample people. Their password is <code>{demoPassword}</code>.
            </p>
          </section>
        )}
      </div>
      <SignInPicture />
    </div>
  )
}
