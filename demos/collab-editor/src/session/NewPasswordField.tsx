import { TextField } from "../components/TextField"

interface NewPasswordFieldProps {
  label: string
  value: string
  onChange(value: string): void
}

export function NewPasswordField(props: NewPasswordFieldProps) {
  return (
    <TextField
      type="password"
      autoComplete="new-password"
      minLength={8}
      maxLength={128}
      hint="At least 8 characters."
      required
      {...props}
    />
  )
}
