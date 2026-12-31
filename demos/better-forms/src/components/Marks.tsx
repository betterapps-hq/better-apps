import { HeartIcon, StarIcon } from "lucide-react"
import type { Question } from "../questions/question"

interface MarksProps {
  value: number
  shape: Question["shape"]
}

export const markSteps = [1, 2, 3, 4, 5] as const

/** A rating someone gave, drawn. */
export function Marks({ value, shape }: MarksProps) {
  const Icon = shape === "hearts" ? HeartIcon : StarIcon
  return (
    <span className="marks">
      <span className="visually-hidden">
        {value} of 5 {shape}
      </span>
      {markSteps.map((step) => (
        <Icon key={step} aria-hidden="true" className={step <= value ? "is-given" : ""} />
      ))}
    </span>
  )
}
