import { Button } from "@buildkitgg/shadcn"
import { UploadIcon } from "lucide-react"
import { useRef } from "react"

interface AddFileButtonProps {
  label: string
  onAdd: (files: File[]) => void
}

export function AddFileButton({ label, onAdd }: AddFileButtonProps) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          onAdd([...(event.target.files ?? [])])
          // So picking the same file again counts as a change.
          event.target.value = ""
        }}
      />
      <Button variant="outline" size="sm" onClick={() => input.current?.click()}>
        <UploadIcon />
        {label}
      </Button>
    </>
  )
}
