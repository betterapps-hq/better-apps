import { Button } from "@buildkitgg/shadcn"
import { PersonAvatar } from "../components/PersonAvatar"

interface DemoAccountsProps {
  people: readonly { name: string; email: string; about: string }[]
  onSignIn: (email: string) => void
}

/** The sample accounts, each with a button that signs in to it. */
export function DemoAccounts({ people, onSignIn }: DemoAccountsProps) {
  return (
    <section className="stack demo-section" aria-labelledby="demo-accounts">
      <h2 id="demo-accounts">Or try a demo account</h2>
      <ul className="demo-accounts lined">
        {people.map(({ name, email, about }) => (
          <li key={email}>
            <PersonAvatar name={name} />
            <div className="stack grow">
              <strong>{name}</strong>
              <span className="muted">{about}</span>
            </div>
            <Button variant="outline" size="sm" aria-label={`Sign in as ${name}`} onClick={() => onSignIn(email)}>
              Sign in
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
