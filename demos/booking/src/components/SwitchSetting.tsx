import { Switch } from "@buildkitgg/shadcn"
import { useId } from "react"

interface SwitchSettingProps {
  title: string
  about?: string
  isOn: boolean
  onChange: (isOn: boolean) => void
  isDisabled?: boolean
}

/** Something that's on or off, with its name first. */
export function SwitchSetting({ title, about, isOn, onChange, isDisabled }: SwitchSettingProps) {
  const id = useId()
  return (
    <div className="setting">
      <div className="setting-text">
        <label htmlFor={id}>{title}</label>
        {about && (
          <p id={`${id}-about`} className="muted">
            {about}
          </p>
        )}
      </div>
      <Switch
        id={id}
        checked={isOn}
        onCheckedChange={onChange}
        disabled={isDisabled}
        aria-describedby={about ? `${id}-about` : undefined}
      />
    </div>
  )
}
