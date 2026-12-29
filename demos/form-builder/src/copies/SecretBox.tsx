import { Button } from "@buildkitgg/shadcn"
import { CopyIcon } from "lucide-react"
import { copyText } from "../lib/copyText"

interface SecretBoxProps {
  secret: string
  /** Whether something else is more important to press. */
  isQuiet?: boolean
}

/** A new secret, to copy into the other app. */
export function SecretBox({ secret, isQuiet = false }: SecretBoxProps) {
  return (
    <div className="secret-box">
      <code className="grow">{secret}</code>
      <Button
        className={isQuiet ? "button-line button-sm" : "button-sm"}
        {...(isQuiet ? { variant: "outline" } : {})}
        aria-label="Copy the secret"
        onClick={() => void copyText(secret, "Secret")}
      >
        <CopyIcon />
        Copy
      </Button>
    </div>
  )
}
