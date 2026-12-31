import { Button, InputGroup, InputGroupInput } from "@buildkitgg/shadcn"
import { FormField } from "@buildkitgg/shadcn-form-controls"
import { EyeIcon, EyeOffIcon } from "lucide-react"
import { useState } from "react"
import { useFieldContext } from "./formContext"

interface PasswordFieldProps {
  label: string
  autoComplete: "current-password" | "new-password"
  hint?: string
}

/** A password, which can be shown while it's typed. */
export function PasswordField({ label, autoComplete, hint }: PasswordFieldProps) {
  const field = useFieldContext<string>()
  const [isShown, setShown] = useState(false)
  const [error] = field.state.meta.errors as (string | undefined)[]
  return (
    <FormField label={label} hint={hint} error={error}>
      {(control) => (
        <InputGroup>
          <InputGroupInput
            type={isShown ? "text" : "password"}
            name={field.name}
            autoComplete={autoComplete}
            autoCapitalize="none"
            spellCheck={false}
            value={field.state.value}
            onBlur={field.handleBlur}
            onChange={(event) => field.handleChange(event.target.value)}
            {...control}
          />
          <Button
            variant="ghost"
            className="button-quiet button-icon password-eye"
            aria-label={isShown ? "Hide the password" : "Show the password"}
            onClick={() => setShown(!isShown)}
          >
            {isShown ? <EyeOffIcon /> : <EyeIcon />}
          </Button>
        </InputGroup>
      )}
    </FormField>
  )
}
