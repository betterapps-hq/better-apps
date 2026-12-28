import { RadioGroup, RadioGroupItem } from "@buildkitgg/shadcn"
import { CheckIcon } from "lucide-react"
import { colorWord } from "./colorWords"

interface LogoColorsProps {
  colors: readonly string[]
  value: string
  onPick: (color: string) => void
}

/** The colors that were found in the logo, to pick one as the brand's. */
export function LogoColors({ colors, value, onPick }: LogoColorsProps) {
  return (
    <div className="stack gap-2">
      <h2 id="logo-colors" className="setting-title">
        Colors we found in your logo
      </h2>
      <RadioGroup
        className="logo-colors"
        aria-labelledby="logo-colors"
        value={value.toUpperCase()}
        onValueChange={(picked) => onPick(String(picked))}
      >
        {colors.map((color) => (
          <label key={color} htmlFor={`logo-color-${color.slice(1)}`} className="logo-color">
            <RadioGroupItem
              id={`logo-color-${color.slice(1)}`}
              value={color.toUpperCase()}
              className="visually-hidden"
            />
            <span className="swatch" style={{ background: color }} />
            <span className="grow">
              <strong>{colorWord(color)}</strong>
              <span className="muted small">{color.toUpperCase()}</span>
            </span>
            <CheckIcon className="icon" />
          </label>
        ))}
      </RadioGroup>
    </div>
  )
}
