import { createFileRoute, Link } from "@tanstack/react-router"
import { visitors } from "../demo"
import { letters } from "../letters"

export const Route = createFileRoute("/")({ component: Letters })

function Letters() {
  return (
    <main className="letters">
      <h1>Letters</h1>
      <p>Open one in two windows, as two people, and write it together.</p>
      <ul>
        {letters.map(({ id, title }) => (
          <li key={id}>
            <h2>
              <Link to="/letters/$letterId" params={{ letterId: id }}>
                {title}
              </Link>
            </h2>
            <nav aria-label={`Open “${title}” as`}>
              <span>Open as</span>
              {visitors.map((visitor) => (
                <Link key={visitor.id} to="/letters/$letterId" params={{ letterId: id }} search={{ as: visitor.id }}>
                  {visitor.name}
                </Link>
              ))}
            </nav>
          </li>
        ))}
      </ul>
    </main>
  )
}
