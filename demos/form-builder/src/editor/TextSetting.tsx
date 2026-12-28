import { Input } from "@buildkitgg/shadcn"
import { useId, type ComponentProps } from "react"

interface TextSettingProps extends Omit<ComponentProps<typeof Input>, "id" | "onChange" | "value"> {
  label: string
  value: string
  onChange: (value: string) => void
  /** Whether its name is always above it. */
  isUnder?: boolean
}

/** A box with its name in front of what's in it, or above it on a phone. */
export function TextSetting({ label, onChange, isUnder = false, ...input }: TextSettingProps) {
  const id = useId()
  return (
    <div className={`setting ${isUnder ? "is-under" : ""}`}>
      <label htmlFor={id} className="setting-label">
        {label}
      </label>
      <Input {...input} id={id} onChange={({ target }) => onChange(target.value)} />
    </div>
  )
}
