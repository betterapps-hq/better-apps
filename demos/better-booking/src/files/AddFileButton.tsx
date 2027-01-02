import { Button } from "@buildkitgg/shadcn"
import { useFileDialog } from "@mantine/hooks"
import { UploadIcon } from "lucide-react"
import type { AttachmentTypes } from "../appTypes"
import { attachmentsRepository } from "../repositories"

interface AddFileButtonProps {
  /** What the files go on, which says what kinds it takes. */
  subjectType: AttachmentTypes["subjectType"]
  label: string
  onAdd: (files: File[]) => void
}

export function AddFileButton({ subjectType, label, onAdd }: AddFileButtonProps) {
  // It starts empty each time, so picking the same file again counts as a change.
  const { data: settings = null } = attachmentsRepository.useAttachmentSettings({ subjectType: subjectType })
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
