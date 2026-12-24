import { useNeedsSignIn } from "@better-apps/short-links/react"
import {
  Avatar,
  AvatarFallback,
  Button,
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
  Input
} from "@buildkitgg/shadcn"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { ChevronRightIcon } from "lucide-react"
import { useState, type FormEvent } from "react"
import { BrandMark, initials } from "../app-shell"
import { demoPassword, demoUsers } from "../demo-users"
import { SignInPicture } from "../sign-in-picture"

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

/** Signs in through Better Auth's route, and returns the reason when it fails. */
async function signIn(email: string, password: string): Promise<string | null> {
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
  return body.message ?? "You couldn’t be signed in."
}

/** Says so when it's someone's shared invoice that brought them here. */
function SharedInvoice({ invoiceId }: { invoiceId: string }) {
  const { needsSignIn } = useNeedsSignIn({ subjectType: "invoice", subjectId: invoiceId })
  return needsSignIn ? <p className="muted">Someone shared an invoice with you. Sign in to see it.</p> : null
}

function SignIn() {
  const { returnTo } = Route.useLoaderData()
  const invoiceId = /^\/invoices\/([^/?#]+)/.exec(returnTo)?.[1]
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  /** Who's being signed in. */
  const [busy, setBusy] = useState<string | null>(null)

  async function submit(asEmail: string, asPassword: string) {
    if (busy) {
      return
    }
    setBusy(asEmail)
    setError(null)
    const failure = await signIn(asEmail, asPassword)
    if (failure) {
      setError(failure)
      setBusy(null)
      return
    }
    // A full load, so nothing loaded for the signed-out page stays in the browser's stores.
    window.location.assign(returnTo)
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void submit(email, password)
  }

  return (
    <div className="sign-in">
      <div className="sign-in-form">
        <header>
          <BrandMark />
          <h1>Sign in to Better Invoices</h1>
          {invoiceId && <SharedInvoice invoiceId={invoiceId} />}
        </header>
        <form onSubmit={handleSubmit}>
          <FieldGroup>
            <Field data-invalid={error ? true : undefined}>
              <FieldLabel htmlFor="email">Email</FieldLabel>
              <Input
                id="email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "sign-in-error" : undefined}
              />
            </Field>
            <Field data-invalid={error ? true : undefined}>
              <FieldLabel htmlFor="password">Password</FieldLabel>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "sign-in-error" : undefined}
              />
              {error && (
                <FieldError id="sign-in-error" role="alert">
                  {error}
                </FieldError>
              )}
            </Field>
            {/* aria-disabled rather than disabled, so the button keeps focus while it works. */}
            <Button type="submit" aria-disabled={busy !== null}>
              {busy !== null && busy === email ? "Signing in" : "Sign in"}
            </Button>
          </FieldGroup>
        </form>
        <section aria-labelledby="demo-title">
          <FieldSeparator>
            <h2 id="demo-title">Or try it as</h2>
          </FieldSeparator>
          <ul>
            {demoUsers.map((person) => (
              <li key={person.email}>
                <button
                  type="button"
                  className="demo-person"
                  aria-disabled={busy !== null}
                  onClick={() => void submit(person.email, demoPassword)}
                >
                  <Avatar aria-hidden="true">
                    <AvatarFallback>{initials(person.name)}</AvatarFallback>
                  </Avatar>
                  <span>
                    <strong>
                      <span className="visually-hidden">Sign in as </span>
                      {person.name}
                    </strong>
                    <span className="muted">
                      {busy === person.email ? "Signing in" : `${person.role}, ${person.part}`}
                    </span>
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
      </div>
      <SignInPicture />
    </div>
  )
}
