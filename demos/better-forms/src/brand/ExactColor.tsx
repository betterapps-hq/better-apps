import { Button, InputGroup, InputGroupAddon, InputGroupInput } from "@buildkitgg/shadcn"
import { PipetteIcon } from "lucide-react"
import { useId, useState } from "react"
import { readColor } from "./color"
import { useScreenColor } from "./useScreenColor"

interface ExactColorProps {
  value: string
  onPick: (color: string) => void
}

/** A color by its code, or picked from anywhere on the screen where the browser can do that. */
export function ExactColor({ value, onPick }: ExactColorProps) {
  const id = useId()
  const screen = useScreenColor()
  // What's typed isn't a color until all of it is there.
  const [typed, setTyped] = useState<string | null>(null)
  const isWrong = typed !== null && !readColor(typed)
  return (
    <div className="stack gap-2">
      <label htmlFor={id} className="muted small">
        Or type your exact color
      </label>
      <div className="exact-color">
        <InputGroup>
          <InputGroupAddon>
            <span className="swatch" style={{ background: value }} aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            id={id}
            value={typed ?? value.toUpperCase()}
            maxLength={9}
            spellCheck={false}
            aria-invalid={isWrong || undefined}
            aria-describedby={isWrong ? `${id}-wrong` : undefined}
            onChange={({ target }) => {
              setTyped(target.value)
              const color = readColor(target.value)
              if (color) {
                onPick(color)
              }
            }}
            onBlur={() => {
              if (!isWrong) {
                setTyped(null)
              }
            }}
          />
        </InputGroup>
        {screen.isSupported && (
          <Button
            variant="outline"
            className="button-line"
            onClick={async () => {
              const color = await screen.pick()
              if (color) {
                setTyped(null)
                onPick(color)
              }
            }}
          >
            <PipetteIcon />
            Pick on screen
          </Button>
        )}
      </div>
      {isWrong && (
        <p id={`${id}-wrong`} className="with-warning small">
          A color looks like #2C51D2.
        </p>
      )}
    </div>
  )
}
