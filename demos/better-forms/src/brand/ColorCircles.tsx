import { RadioGroup, RadioGroupItem } from "@buildkitgg/shadcn"
import { CheckIcon } from "lucide-react"
import { brandColors, paletteOf } from "./color"

interface ColorCirclesProps {
  label: string
  value: string | null
  /** Colors that are offered another way already. */
  without?: string
  onPick: (color: string) => void
}

/** Colors to pick from by name. */
export function ColorCircles({ label, value, without, onPick }: ColorCirclesProps) {
  return (
    <RadioGroup
      className="color-circles"
      aria-label={label}
      value={value?.toUpperCase() ?? null}
      onValueChange={(picked) => onPick(String(picked))}
    >
      {brandColors
        .filter((color) => color.value !== without?.toUpperCase())
        .map(({ name, value: color }) => (
          <label key={color} className="color-circle">
            <RadioGroupItem value={color} className="visually-hidden" />
            <span className="color-dot" style={{ background: color, color: paletteOf(color).onFill }}>
              <CheckIcon />
            </span>
            {name}
          </label>
        ))}
    </RadioGroup>
  )
}
