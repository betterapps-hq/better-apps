import { Card, CardContent, CardHeader, Checkbox, RadioGroup, RadioGroupItem } from "@buildkitgg/shadcn"
import { useId } from "react"
import { PersonAvatar } from "../components/PersonAvatar"
import type { Hosting } from "../scheduling/types"
import { useViewer } from "../session/useViewer"

interface HostsCardProps {
  hosting: Hosting
  hostIds: readonly string[]
  /** How many each person has this month, or `null` before it can be booked. */
  hosted: Record<string, number> | null
  nextHostId: string | null
  onChange: (change: { hosting: Hosting; hostIds: string[] }) => void
  isDisabled: boolean
}

const ways: { value: Hosting; title: string; about: string }[] = [
  { value: "one", title: "One host", about: "Always the same person." },
  { value: "turns", title: "Take turns", about: "Whoever is free and has had the fewest calls." },
  { value: "together", title: "Everyone together", about: "All hosts have to be free." }
]

/** Who hosts an event type, and how several people share it. */
export function HostsCard({ hosting, hostIds, hosted, nextHostId, onChange, isDisabled }: HostsCardProps) {
  const { people } = useViewer()
  const id = useId()
  const pick = (hostId: string, isPicked: boolean) => {
    if (hosting === "one") {
      onChange({ hosting, hostIds: [hostId] })
      return
    }
    onChange({ hosting, hostIds: isPicked ? [...hostIds, hostId] : hostIds.filter((other) => other !== hostId) })
  }
  return (
    <Card>
      <CardHeader>
        <h2 id={`${id}-title`}>Hosts</h2>
      </CardHeader>
      <CardContent className="stack gap-6">
        <RadioGroup
          className="options"
          aria-labelledby={`${id}-title`}
          value={hosting}
          disabled={isDisabled}
          onValueChange={(next) => {
            const way = next as Hosting
            onChange({ hosting: way, hostIds: way === "one" ? hostIds.slice(0, 1) : [...hostIds] })
          }}
        >
          {ways.map(({ value, title, about }) => (
            <label key={value} className="option option-tinted" htmlFor={`${id}-${value}-choice`}>
              <RadioGroupItem
                id={`${id}-${value}-choice`}
                value={value}
                aria-labelledby={`${id}-${value}`}
                aria-describedby={`${id}-${value}-about`}
              />
              <div className="option-text">
                <strong id={`${id}-${value}`}>{title}</strong>
                <p id={`${id}-${value}-about`}>{about}</p>
              </div>
            </label>
          ))}
        </RadioGroup>
        <ul className="stack gap-1" aria-label="People">
          {people.map((person) => (
            <li key={person.id}>
              <label className="host-choice">
                <Checkbox
                  aria-label={person.name}
                  checked={hostIds.includes(person.id)}
                  disabled={isDisabled}
                  onCheckedChange={(isPicked) => pick(person.id, isPicked)}
                />
                <PersonAvatar name={person.name} size={28} />
                <span className="grow">{person.name}</span>
                {hosted && (
                  <span className="muted">
                    {hosted[person.id] ?? 0} this month
                    {hosting === "turns" && nextHostId === person.id && ", next"}
                  </span>
                )}
              </label>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
