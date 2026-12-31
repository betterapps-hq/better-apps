import { useAttachmentSettings } from "@better-apps/attachments/react"
import { Button } from "@buildkitgg/shadcn"
import { useFileDialog } from "@mantine/hooks"
import { UploadIcon } from "lucide-react"
import type { AttachmentTypes } from "../appTypes"

interface AddFileButtonProps {
  /** What the files go on, which says what kinds it takes. */
  subjectType: AttachmentTypes["subjectType"]
  label: string
  onAdd: (files: File[]) => void
}

export function AddFileButton({ subjectType, label, onAdd }: AddFileButtonProps) {
  // It starts empty each time, so picking the same file again counts as a change.
  const { settings } = useAttachmentSettings<AttachmentTypes>(subjectType)
  const { open } = useFileDialog({
    resetOnOpen: true,
    ...(settings?.contentTypes ? { accept: settings.contentTypes.join(",") } : {}),
    onChange: (files) => files?.length && onAdd([...files])
  })
  return (
    <Button variant="outline" size="sm" onClick={open}>
      <UploadIcon />
      {label}
    </Button>
  )
}
