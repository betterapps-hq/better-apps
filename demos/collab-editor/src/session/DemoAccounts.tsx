import { Button, FieldError } from "@buildkitgg/shadcn"
import { Face } from "../people/Face"
import { inkAt } from "../people/inks"
import { authRequest } from "./authRequest"
import { useSubmit } from "./useSubmit"

interface DemoAccountsProps {
  people: readonly { name: string; email: string }[]
  /** The one they all have. */
  password: string
  onSignedIn(): void
}

/** Sample accounts to come in as with one press. */
export function DemoAccounts({ people, password, onSignedIn }: DemoAccountsProps) {
  const { error, isBusy, submit } = useSubmit()
  return (
    <section className="demo-accounts" aria-labelledby="demo-accounts">
      <h2 id="demo-accounts" className="ruled">
        Or come in as
      </h2>
      {error && <FieldError role="alert">{error}</FieldError>}
      <ul>
        {people.map(({ name, email }, place) => (
          <li key={email}>
            <Button
              variant="outline"
              aria-disabled={isBusy}
              onClick={() => void submit(() => authRequest("sign-in/email", { email, password }), onSignedIn)}
            >
              <Face person={{ userId: null, name }} ink={inkAt(place)} size="sm" />
              {name}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
