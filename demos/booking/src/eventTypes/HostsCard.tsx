import { Card, CardContent, CardHeader, Checkbox, RadioGroup, RadioGroupItem } from "@buildkitgg/shadcn"
import { useId } from "react"
import { PersonAvatar } from "../components/PersonAvatar"
import { useViewer } from "../session/useViewer"
import type { Hosting } from "./hosting"

interface HostsCardProps {
  value: Hosting
  onChange: (value: Hosting) => void
  isDisabled: boolean
}

const ways: { value: Hosting["way"]; title: string; about: string }[] = [
  { value: "one", title: "One host", about: "Always the same person." },
  { value: "maxAvailability", title: "Take turns", about: "Whoever is free and was booked longest ago." },
  { value: "maxFairness", title: "Share evenly", about: "Hosts who were just booked wait their turn." },
  { value: "collective", title: "Everyone together", about: "All hosts have to be free." }
]

/** Who hosts an event type, and how several people share it. */
export function HostsCard({ value: { way, userIds }, onChange, isDisabled }: HostsCardProps) {
  const { people } = useViewer()
  const id = useId()
  const pick = (userId: string, isPicked: boolean) => {
    if (way === "one") {
      onChange({ way, userIds: [userId] })
      return
    }
    onChange({ way, userIds: isPicked ? [...userIds, userId] : userIds.filter((other) => other !== userId) })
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
          value={way}
          disabled={isDisabled}
          onValueChange={(next: Hosting["way"]) =>
            onChange({ way: next, userIds: next === "one" ? userIds.slice(0, 1) : userIds })
          }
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
          {people.map((person) => {
            const isPicked = userIds.includes(person.id)
            // Someone has to host it, so the last one stays until another is picked.
            const isLast = isPicked && userIds.length === 1
            return (
              <li key={person.id}>
                <label className="host-choice">
                  <Checkbox
                    aria-label={person.name}
                    checked={isPicked}
                    disabled={isDisabled || isLast}
                    onCheckedChange={(next) => pick(person.id, next)}
                  />
                  <PersonAvatar name={person.name} size={28} />
                  <span className="grow">{person.name}</span>
                </label>
              </li>
            )
          })}
        </ul>
      </CardContent>
    </Card>
  )
}
