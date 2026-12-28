import { Button } from "@buildkitgg/shadcn"
import { PersonAvatar } from "../components/PersonAvatar"

interface DemoAccountsProps {
  people: readonly { name: string; email: string; about: string }[]
  onSignIn: (email: string) => void
}

/** The sample accounts, each with a button that signs in to it. */
export function DemoAccounts({ people, onSignIn }: DemoAccountsProps) {
  return (
    <section className="demo-accounts" aria-labelledby="demo-accounts">
      <h2 id="demo-accounts">Or try a sample account</h2>
      <ul>
        {people.map(({ name, email, about }) => (
          <li key={email}>
            <PersonAvatar name={name} />
            <span className="stack grow">
              <strong>{name}</strong>
              <span className="muted small">{about}</span>
            </span>
            <Button
              variant="ghost"
              className="button-line button-sm"
              aria-label={`Sign in as ${name}`}
              onClick={() => onSignIn(email)}
            >
              Sign in
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
