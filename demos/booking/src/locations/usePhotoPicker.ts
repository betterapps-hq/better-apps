import { useAttachmentsClient } from "@better-apps/attachments/react"
import { useFileDialog } from "@mantine/hooks"
import { useState } from "react"
import type { App } from "../appTypes"
import { whyNotAPhoto, type PhotoValue, type PickedPhoto } from "./photos"
import { photoLimits, type PlaceType } from "./photoTypes"

export interface PhotoPickerProps {
  /** What it's a photo of. */
  subjectType: PlaceType
  value: PhotoValue
  onChange: (change: (current: PhotoValue) => PhotoValue) => void
}

/** Picks a photo and starts to upload it, so it's there by the time the form is saved. */
export function usePhotoPicker({ subjectType, value, onChange }: PhotoPickerProps) {
  const client = useAttachmentsClient<App>()
  const [error, setError] = useState<string | null>(null)
  const [uploading, setUploading] = useState<PickedPhoto | null>(null)

  async function pick(file: File) {
    const refused = whyNotAPhoto(file)
    setError(refused)
    if (refused) {
      return
    }
    const picked: PickedPhoto = {
      url: URL.createObjectURL(file),
      file: client.startUpload(file, { subjectType }).done
    }
    onChange(() => picked)
    setUploading(picked)
    try {
      await picked.file
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
      onChange((current) => (current === picked ? value : current))
    }
    setUploading((current) => (current === picked ? null : current))
  }

  const { open } = useFileDialog({
    // It starts empty each time, so picking the same photo again counts as a change.
    resetOnOpen: true,
    multiple: false,
    accept: photoLimits.contentTypes.join(","),
    onChange: (files) => files?.[0] && void pick(files[0])
  })

  return { error, isUploading: uploading !== null, open, pick }
}
