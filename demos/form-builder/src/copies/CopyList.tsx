import { Button } from "@buildkitgg/shadcn"
import { CopyRow } from "./CopyRow"
import { notArrived } from "./troubleWords"
import type { AppCopies } from "./useAppCopies"
import type { CopyApp } from "./webhooks"
import { daysOfCopies } from "./webhookSettings"

interface CopyListProps {
  app: CopyApp
  list: AppCopies
  openId: string | undefined
}

const withMore = (amount: number, hasMore: boolean) => `${amount.toLocaleString("en-US")}${hasMore ? "+" : ""}`

/** Every copy an app got, or should have. */
export function CopyList({ app, list, openId }: CopyListProps) {
  const { copies, only, hasOthers, arrived, toGo, hasMoreArrived, hasMoreMissing, loadMore, state } = list
  const missing = list.missing.length
  const allArrived = `${withMore(arrived, hasMoreArrived)} arrived`
  const missingWords = withMore(missing, hasMoreMissing)
  const heading = {
    resumed: toGo > 0 ? `${toGo} to go` : "Everything arrived",
    missing: notArrived({ amount: missing, words: missingWords })
  }
  return (
    <section className="card copy-list" aria-labelledby="copies">
      <header className="copy-list-top">
        <h2 id="copies">{only ? heading[only] : `Last ${daysOfCopies} days`}</h2>
        {hasOthers && (
          <Button variant="link" className="text-link" onClick={list.showAll}>
            Show all {withMore(arrived + missing, hasMoreArrived || hasMoreMissing)}
          </Button>
        )}
        {!only && arrived + missing > 0 && (
          <span className="muted">
            {missing > 0 ? `${allArrived}, ${missingWords} ${missing === 1 ? "hasn’t" : "haven’t"}` : allArrived}
          </span>
        )}
      </header>
      {copies.length > 0 && (
        <ul>
          {copies.map((listed) => (
            <li key={listed.copy.id}>
              <CopyRow {...listed} app={app} isOpen={listed.copy.id === openId} isResumed={only === "resumed"} />
            </li>
          ))}
        </ul>
      )}
      {copies.length === 0 && state === "ready" && (
        <p className="copy-none muted">Nothing yet. The next copy shows here.</p>
      )}
      {copies.length === 0 && state === "error" && (
        <p className="links-missing">
          <span className="grow">These copies didn’t load.</span>
          <Button variant="outline" className="button-line" onClick={() => void list.refresh()}>
            Try again
          </Button>
        </p>
      )}
      {loadMore && (
        <Button variant="ghost" className="button-pen copy-more" onClick={() => void loadMore()}>
          Show more
        </Button>
      )}
    </section>
  )
}
