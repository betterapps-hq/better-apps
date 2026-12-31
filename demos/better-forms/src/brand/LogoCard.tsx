import type { FileInfo } from "@better-apps/attachments/client"
import { useAttachmentsUploader } from "@better-apps/uploadcn/react"
import { Button } from "@buildkitgg/shadcn"
import { Upload, useUploadSelector } from "@uploadcn/react"
import { ImageUpIcon } from "lucide-react"
import { useEffect, useEffectEvent } from "react"
import type { AttachmentTypes } from "../appTypes"
import { whyNotFile } from "../files/whyNotFile"
import { brandType, pictureFiles } from "../server/recordTypes"
import { useViewer } from "../session/useViewer"

interface LogoCardProps {
  logo: { url: string; name: string } | null
  onAdd: (uploaded: FileInfo, file: File) => void
  onRemove: () => void
}

/** The organization's logo, or a place to add one. Files can be dropped on it too. */
export function LogoCard({ logo, onAdd, onRemove }: LogoCardProps) {
  const { organization } = useViewer()
  const uploader = useAttachmentsUploader<AttachmentTypes>(
    { subjectType: brandType, subjectId: organization.orgId },
    // One at a time takes the place of the last. Saving takes away the ones that aren't used.
    { maxFiles: 1, duplicates: "allow" }
  )
  const item = useUploadSelector(uploader, (state) => state.items.at(-1))
  const problem = item && whyNotFile(item, { ...pictureFiles, wrongType: "Choose an SVG, PNG, JPEG or WebP file." })

  const add = useEffectEvent((uploaded: FileInfo, file: File) => onAdd(uploaded, file))
  useEffect(() => uploader.on("success", ({ item: { result, file } }) => result && add(result, file)), [uploader])

  return (
    <Upload.Root uploader={uploader} multiple={false}>
      <Upload.Dropzone clickable={false} className="card logo-card">
        <span className="logo-choice-picture" aria-hidden="true">
          {logo ? <img src={logo.url} alt="" /> : <ImageUpIcon />}
        </span>
        <div className="grow">
          <h2>{logo ? "Logo" : "Add your logo"}</h2>
          <p className="muted small">
            {item && !problem && `Adding ${item.name}`}
            {!item && (logo ? logo.name : "We’ll find your colors in it. Until then, people see your name.")}
          </p>
          {problem && (
            <p className="with-warning small" role="alert">
              {problem}
            </p>
          )}
        </div>
        <Upload.Trigger
          render={<Button variant={logo ? "outline" : "default"} className={logo ? "button-line button-sm" : ""} />}
          // A file that couldn't be added makes room for the next one.
          onClick={() => uploader.remove()}
        >
          {logo ? "Change it" : "Choose a file"}
        </Upload.Trigger>
        {logo && (
          <Button variant="ghost" className="button-quiet button-sm" aria-label="Remove the logo" onClick={onRemove}>
            Remove
          </Button>
        )}
      </Upload.Dropzone>
    </Upload.Root>
  )
}
