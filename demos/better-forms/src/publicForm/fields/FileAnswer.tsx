import { FormField, type FormFieldControlProps } from "@buildkitgg/shadcn-form-controls"
import { Upload, type UploadMessages } from "@uploadcn/react"
import { CameraIcon, PaperclipIcon, PlusIcon } from "lucide-react"
import { fileSize } from "../../lib/words"
import type { Question } from "../../questions/question"
import type { ShownFile } from "../../server/files.server"
import { answerFiles } from "../../server/recordTypes"
import { FileRow } from "./FileRow"
import { askedWith, type KnownFiles, type QuestionProps } from "./questionProps"
import { UploadRow } from "./UploadRow"
import { useAnswerFiles } from "./useAnswerFiles"

interface FileAnswerProps extends QuestionProps {
  files: KnownFiles
  /** Runs once a file is in, with what a page needs to show it. */
  onFile: (file: ShownFile) => void
}

const messages: Partial<UploadMessages> = {
  added: (count) => (count === 1 ? "Adding 1 file" : `Adding ${count} files`),
  uploaded: (name) => `${name} is added`,
  completed: () => "",
  failed: (name) => `${name} didn’t go through`,
  rejected: (name) => `${name} can’t be added`,
  cancelled: (name) => `Stopped adding ${name}`,
  progress: (name) => `Adding ${name}`,
  retry: (name) => `Try adding ${name} again`,
  cancel: (name) => `Stop adding ${name}`,
  remove: (name) => `Remove ${name}`
}

/** A question that's answered with photos or other files. They go up while the rest is filled in. */
export function FileAnswer({ form, question, files, onFile }: FileAnswerProps) {
  const { accepts } = question
  const { label, hint, required, fieldProps } = askedWith(question)
  const { name, uploader, items, whyNotFiles } = useAnswerFiles({ form, question, onFile })
  const uploaded = new Set(items.map(({ result }) => result?.id))
  return (
    <form.Field name={name} validators={{ onSubmit: ({ value }) => whyNotFiles(value ?? []) }}>
      {(field) => {
        const [error] = field.state.meta.errors
        const before = (field.state.value ?? []).filter((fileId) => !uploaded.has(fileId))
        return (
          <FormField {...fieldProps} label={label} required={required} hint={hint} error={error}>
            {(control) => (
              <Upload.Root uploader={uploader} multiple messages={messages} aria-busy={false}>
                <Upload.Dropzone
                  clickable={false}
                  render={(props, { isDragging }) => (
                    <div {...props} className={`file-answer ${isDragging ? "is-over" : ""}`} />
                  )}
                >
                  {before.length > 0 && (
                    <ul className="files">
                      {before.map((fileId) => {
                        const file = files[fileId]
                        return (
                          file && (
                            <FileRow
                              key={fileId}
                              file={file}
                              onRemove={() => field.handleChange((ids) => ids.filter((each) => each !== fileId))}
                            />
                          )
                        )
                      })}
                    </ul>
                  )}
                  {items.length > 0 && (
                    <Upload.List className="files">
                      <UploadRow accepts={accepts} />
                    </Upload.List>
                  )}
                  {before.length + items.length > 0 ? (
                    <Upload.Trigger className="add-another">
                      <PlusIcon className="icon" />
                      Add another
                    </Upload.Trigger>
                  ) : (
                    <FileDrop accepts={accepts} control={control} />
                  )}
                </Upload.Dropzone>
              </Upload.Root>
            )}
          </FormField>
        )
      }}
    </form.Field>
  )
}

interface FileDropProps {
  accepts: Question["accepts"]
  control: FormFieldControlProps
}

/** Where the first file goes, by pressing it or dropping a file on it. */
function FileDrop({ accepts, control }: FileDropProps) {
  const wordsId = `${control.id}-words`
  const isPhoto = accepts === "photos"
  const Icon = isPhoto ? CameraIcon : PaperclipIcon
  const what = isPhoto ? "a photo" : "a file"
  const most = `Up to ${fileSize(answerFiles.maxSize)}`
  return (
    <Upload.Trigger
      className="file-drop"
      id={control.id}
      aria-labelledby={`${control["aria-labelledby"]} ${wordsId}`}
      aria-describedby={control["aria-describedby"]}
    >
      <Icon className="icon" />
      <span id={wordsId} className="file-drop-words">
        <strong className="only-narrow">{isPhoto ? "Take or choose a photo" : "Choose a file"}</strong>
        <span className="only-narrow small">{most}</span>
        <strong className="only-wide">Choose {what}</strong>
        <span className="only-wide">or drop it here. {most}.</span>
      </span>
    </Upload.Trigger>
  )
}
