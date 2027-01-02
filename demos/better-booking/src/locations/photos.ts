import type { AttachmentsClient } from "@better-apps/attachments/react"
import type { AttachmentTypes } from "../appTypes"
import type { Photo } from "../server/locations"
import { photoLimits, type PlaceType } from "./photoTypes"

/** A photo that was just picked. It shows while it's still on its way up. */
export interface PickedPhoto {
  url: string
  /** Its file, once the server has it. */
  file: Promise<{ id: string }>
}

/** What a form has for a place's photo. */
export type PhotoValue = Photo | PickedPhoto | null

/** Why a file can't be a place's photo, or `null` when it can. */
export function whyNotAPhoto({ type, size }: Pick<File, "type" | "size">): string | null {
  if (!photoLimits.contentTypes.includes(type)) {
    return "Pick a JPG, PNG, WebP or AVIF photo."
  }
  return size > photoLimits.maxSize ? "That photo is over 10 MB. Pick a smaller one." : null
}

/** Puts what was picked on a place, in place of the photo it had. */
export async function savePhoto(
  client: AttachmentsClient<AttachmentTypes>,
  subject: { subjectType: PlaceType; subjectId: string },
  { saved, value }: { saved: PhotoValue; value: PhotoValue }
): Promise<void> {
  if (value && "file" in value) {
    const { id } = await value.file
    await client.attach({ ...subject, fileIds: [id] })
  }
  // The new one is on by now, so the place is never without.
  if (saved && "id" in saved && value !== saved) {
    await client.detach({ ...subject, fileId: saved.id })
  }
}
