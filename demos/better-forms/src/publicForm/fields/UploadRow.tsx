import type { FileInfo } from "@better-apps/uploadcn"
import { isUnderWay } from "@better-apps/uploadcn"
import { Upload, useUploadItem } from "@uploadcn/react"
import { FileTextIcon } from "lucide-react"
import { wrongType } from "../../files/fileTypes"
import { whyNotFile } from "../../files/whyNotFile"
import { fileSize } from "../../lib/words"
import type { Question } from "../../questions/question"
import { answerFiles } from "../../server/recordTypes"
import { FilePicture } from "./FileRow"

/** A file someone just picked: how far it is, or why it can't be added. */
export function UploadRow({ accepts }: Pick<Question, "accepts">) {
  const item = useUploadItem<FileInfo>()
  const problem = whyNotFile(item, { ...answerFiles, wrongType: wrongType[accepts] })
  const isGoing = isUnderWay(item)
  return (
    <Upload.Item className={`file ${problem ? "is-wrong" : ""}`}>
      <FilePicture>
        <Upload.Preview fallback={<FileTextIcon />} thumbnailSize={160} />
      </FilePicture>
      <span className="stack grow">
        <Upload.Name className="file-name" />
        {isGoing && (
          <Upload.Progress
            render={(props, { percent }) => (
              <span {...props} className="file-bar">
                <span style={{ width: `${percent}%` }} />
              </span>
            )}
          />
        )}
        {problem ? (
          <span className="file-problem">{problem}</span>
        ) : (
          <span className="muted small">{isGoing ? describeProgress(item) : fileSize(item.size)}</span>
        )}
      </span>
      <Upload.Retry className="text-link">Try again</Upload.Retry>
      <Upload.Remove className="text-link">{isGoing ? "Stop" : "Remove"}</Upload.Remove>
    </Upload.Item>
  )
}

function describeProgress({ status, progress }: ReturnType<typeof useUploadItem>): string {
  if (status === "paused") {
    return "Waiting for a connection"
  }
  return `Adding, ${Math.round(progress.percent)}% done`
}
