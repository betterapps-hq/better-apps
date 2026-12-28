import { useAttachmentsUploader } from "@better-apps/uploadcn/react"
import { Button } from "@buildkitgg/shadcn"
import { Upload, useUploadSelector } from "@uploadcn/react"
import { ImagePlusIcon, ImageUpIcon } from "lucide-react"
import { useEffect } from "react"
import type { AttachmentTypes } from "../appTypes"
import { formColors } from "../brand/formColors"
import { wrongType } from "../files/fileTypes"
import { whyNotFile } from "../files/whyNotFile"
import { fileSize } from "../lib/words"
import { formType, pictureFiles } from "../server/recordTypes"
import { useViewer } from "../session/useViewer"
import { useFormDraft } from "./useFormDraft"

/** The form's cover photo, or a place to add one. */
export function CoverPhoto() {
  const { form, draft, coverUrl, change, addCover } = useFormDraft()
  const { organization } = useViewer()
  const uploader = useAttachmentsUploader<AttachmentTypes>(
    { subjectType: formType, subjectId: form.id },
    // One at a time takes the place of the last. The server takes away the ones nobody sees anymore.
    { maxFiles: 1, duplicates: "allow" }
  )
  const item = useUploadSelector(uploader, (state) => state.items.at(-1))
  const problem = item && whyNotFile(item, { ...pictureFiles, wrongType: wrongType.photos })

  useEffect(
    () =>
      uploader.on("success", ({ item: { result, file } }) => {
        if (result) {
          addCover(result.id, result.url ?? URL.createObjectURL(file))
        }
      }),
    [uploader, addCover]
  )

  return (
    <Upload.Root uploader={uploader} multiple={false} className="cover-photo">
      <Upload.Dropzone clickable={false} className="cover-drop">
        {coverUrl ? (
          <img src={coverUrl} alt="The cover now" />
        ) : (
          <div className="cover-empty" style={formColors(draft.color ?? organization.color)}>
            <strong>{draft.name || "Untitled form"}</strong>
          </div>
        )}
      </Upload.Dropzone>
      <div className="row">
        <Upload.Trigger
          render={<Button variant="outline" className="button-line button-sm" />}
          // A photo that couldn't be added makes room for the next one.
          onClick={() => uploader.remove()}
        >
          {coverUrl ? <ImageUpIcon /> : <ImagePlusIcon />}
          {coverUrl ? "Change photo" : "Add a photo"}
        </Upload.Trigger>
        {coverUrl && (
          <Button
            variant="ghost"
            className="button-quiet button-sm"
            onClick={() => change((before) => ({ ...before, coverFileId: null }))}
          >
            No photo
          </Button>
        )}
      </div>
      {item && !problem && (
        <output className="muted small">
          Adding {item.name}, {Math.round(item.progress.percent)}% of {fileSize(item.size)}
        </output>
      )}
      {problem && (
        <p className="with-warning small" role="alert">
          {problem}
        </p>
      )}
    </Upload.Root>
  )
}
