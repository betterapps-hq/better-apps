import { Button } from "@buildkitgg/shadcn"
import { useFileDialog } from "@mantine/hooks"
import { UploadIcon } from "lucide-react"

interface AddFileButtonProps {
  label: string
  onAdd: (files: File[]) => void
}

export function AddFileButton({ label, onAdd }: AddFileButtonProps) {
  // It starts empty each time, so picking the same file again counts as a change.
  const { open } = useFileDialog({ resetOnOpen: true, onChange: (files) => files?.length && onAdd([...files]) })
  return (
    <Button variant="outline" size="sm" onClick={open}>
      <UploadIcon />
      {label}
    </Button>
  )
}
