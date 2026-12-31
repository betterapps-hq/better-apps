import { Link } from "@tanstack/react-router"
import { MentionLink } from "../mentions/MentionLink"
import { useSpace } from "../spaces/useSpace"

const mostShown = 3

/** The last few places the viewer was mentioned. */
export function MentionsCard() {
  const { mentions } = useSpace()
  return (
    <section className="card mentions-card" aria-labelledby="mentions-title">
      <div className="section-header">
        <h2 id="mentions-title">Mentions</h2>
        {mentions.length > mostShown && (
          <Link to="/mentions" className="text-link">
            See all
          </Link>
        )}
      </div>
      {mentions.length > 0 ? (
        <ul className="mentions">
          {mentions.slice(0, mostShown).map((mention) => (
            <li key={mention.id}>
              <MentionLink mention={mention} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="quiet">When someone types @ and your name in a comment, it shows up here.</p>
      )}
    </section>
  )
}
