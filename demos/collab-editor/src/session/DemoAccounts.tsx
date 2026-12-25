import { Button } from "@buildkitgg/shadcn"
import { Face } from "../people/Face"
import { inkAt } from "../people/inks"

interface DemoAccountsProps {
  people: readonly { name: string; email: string }[]
  onSignIn(email: string): void
}

/** Sample accounts to come in as with one press. */
export function DemoAccounts({ people, onSignIn }: DemoAccountsProps) {
  return (
    <section className="demo-accounts" aria-labelledby="demo-accounts">
      <h2 id="demo-accounts" className="ruled">
        Or come in as
      </h2>
      <ul>
        {people.map(({ name, email }, place) => (
          <li key={email}>
            <Button variant="outline" onClick={() => onSignIn(email)}>
              <Face person={{ userId: null, name }} ink={inkAt(place)} size="sm" />
              {name}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
