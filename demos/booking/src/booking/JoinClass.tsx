import { Button, Card, CardAction, CardContent, CardFooter, CardHeader, FieldError } from "@buildkitgg/shadcn"
import { getRouteApi } from "@tanstack/react-router"
import { ChevronDownIcon } from "lucide-react"
import { useState, type FormEvent } from "react"
import { TextField } from "../components/TextField"
import { formatTimes } from "../lib/dates"
import { useAction } from "../lib/useAction"
import { atPlace, count, describeWeekdays, firstName } from "../lib/words"
import { joinClass, type BookableClass } from "../scheduling/guest.functions"
import { startGuestSession } from "../session/guestSession"
import { SiteTitle } from "../site/SiteTitle"
import { ClassDateChoice } from "./ClassDateChoice"

const route = getRouteApi("/book/$org/$slug")

/** Dates to show before someone asks for the rest. */
const shownAtFirst = 7

interface SignUpLabelOptions {
  /** Dates with a seat. */
  seats: number
  /** Full dates to wait for. */
  waiting: number
  /** How many dates the class has, when people sign up for all of it. */
  whole: number | null
  isFull: boolean
}

function signUpLabel({ seats, waiting, whole, isFull }: SignUpLabelOptions): string {
  if (whole !== null) {
    return isFull ? "Join the waitlist" : `Sign up for all ${count(whole, "date")}`
  }
  if (!seats && !waiting) {
    return "Sign up"
  }
  if (!seats) {
    return waiting === 1 ? "Join the waitlist" : `Join ${waiting} waitlists`
  }
  return `Sign up for ${count(seats, "date")}${waiting ? ` and ${count(waiting, "waitlist")}` : ""}`
}

/** Signs someone up for a class: the dates they want, and who they are. */
export function JoinClass({ item }: { item: BookableClass }) {
  const { title, dates, hosts, location, bookedAsWhole, question, hasWaitlist, seatsLeft, now } = item
  const { org, slug } = route.useParams()
  const { via } = route.useSearch()
  const navigate = route.useNavigate()
  const { isBusy, run } = useAction()
  const [picked, setPicked] = useState<readonly string[]>([])
  const [isShowingAll, setShowingAll] = useState(false)
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [answer, setAnswer] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [first] = dates
  const [place = location, ...address] = location.split(", ")
  const open = dates.filter((date) => date.seatsLeft > 0)
  const seats = open.filter(({ id }) => picked.includes(id)).length
  const hasAll = open.length > 0 && seats === open.length
  const isFull = seatsLeft === 0
  const canSignUp = !bookedAsWhole || !isFull || hasWaitlist
  const shown = isShowingAll ? dates : dates.slice(0, shownAtFirst)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!bookedAsWhole && !picked.length) {
      setError("Pick a date first.")
      return
    }
    setError(null)
    const joined = await run(
      async () => {
        await startGuestSession()
        const dateIds = bookedAsWhole ? dates.map(({ id }) => id) : [...picked]
        return joinClass({ data: { org, slug, dateIds, guest: { name, email }, answer: answer || null, via } })
      },
      { onRefused: setError }
    )
    if (joined) {
      await navigate({
        to: "/book/$org/bookings/$id",
        params: { org, id: joined.value.bookingId },
        search: { isNew: true }
      })
    }
  }

  return (
    <>
      <SiteTitle
        title={title}
        about={
          <>
            {first && `${describeWeekdays(dates.map(({ start }) => start))}, ${formatTimes(first.start, first.end)}, `}
            with {hosts.map(firstName).join(" and ")} {atPlace(place)}
            {address.length > 0 && <span className="desktop-only">, {address.join(", ")}</span>}
          </>
        }
      />
      <form className="columns join-columns" onSubmit={(event) => void handleSubmit(event)}>
        <Card className="join-dates">
          <CardHeader>
            <h2>{bookedAsWhole ? `All ${dates.length} dates` : "Pick your dates"}</h2>
            {bookedAsWhole
              ? seatsLeft !== null && (
                  <CardAction className="muted">{isFull ? "Full" : `${count(seatsLeft, "seat")} left`}</CardAction>
                )
              : open.length > 1 && (
                  <CardAction>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPicked(hasAll ? [] : open.map(({ id }) => id))}
                    >
                      {hasAll ? "Clear" : "Pick all"}
                    </Button>
                  </CardAction>
                )}
          </CardHeader>
          <CardContent>
            <ul className="lined">
              {shown.map((date) => (
                <li key={date.id}>
                  <ClassDateChoice
                    date={date}
                    now={now}
                    isWhole={bookedAsWhole}
                    hasWaitlist={hasWaitlist}
                    isPicked={picked.includes(date.id)}
                    onPick={(isPicked) =>
                      setPicked(isPicked ? [...picked, date.id] : picked.filter((id) => id !== date.id))
                    }
                  />
                </li>
              ))}
              {shown.length < dates.length && (
                <li className="join-more">
                  <Button variant="ghost" size="sm" onClick={() => setShowingAll(true)}>
                    Show {count(dates.length - shown.length, "more date")}
                    <ChevronDownIcon />
                  </Button>
                </li>
              )}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <h2>Your details</h2>
          </CardHeader>
          <CardContent className="stack gap-6">
            <TextField
              label="Name"
              name="name"
              autoComplete="name"
              required
              maxLength={100}
              value={name}
              onChange={setName}
            />
            <TextField
              label="Email"
              name="email"
              type="email"
              autoComplete="email"
              required
              maxLength={200}
              value={email}
              onChange={setEmail}
            />
            {question && <TextField label={question} maxLength={500} value={answer} onChange={setAnswer} />}
            {error && <FieldError role="alert">{error}</FieldError>}
          </CardContent>
          <CardFooter className="site-footer">
            <Button type="submit" aria-disabled={isBusy} disabled={!canSignUp}>
              {signUpLabel({
                seats,
                waiting: picked.length - seats,
                whole: bookedAsWhole ? dates.length : null,
                isFull
              })}
            </Button>
          </CardFooter>
        </Card>
      </form>
    </>
  )
}
