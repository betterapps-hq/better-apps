import type { AttachedFile } from "@better-apps/attachments/react"
import { schedulingSubjectTypes } from "@better-apps/scheduling/client"
import { Card, CardAction, CardContent, CardDescription, CardHeader } from "@buildkitgg/shadcn"
import { FileCard } from "../files/FileCard"
import { RecordFiles } from "../files/RecordFiles"
import { hostNames } from "../lib/hosts"
import type { BookingEvent } from "../lib/scheduling"
import { authClient } from "../session/authClient"

/** What a class hands out to everyone with a seat. */
export function ClassFiles({ files }: { files: readonly AttachedFile[] }) {
  return (
    <Card>
      <CardHeader>
        <h2>Files</h2>
        <CardDescription>Everyone in the class can open these</CardDescription>
      </CardHeader>
      <CardContent>
        {files.length ? (
          <ul className="file-list">
            {files.map((file) => (
              <li key={file.id}>
                <FileCard file={file} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No files yet.</p>
        )}
      </CardContent>
    </Card>
  )
}

interface BookingFilesProps {
  bookingId: string
  /** Whose it is: the session it was booked in, or `null` when a host booked it. */
  userId: string | null
  hosts: BookingEvent["hosts"]
  /** Whether guests can add files to what they booked. */
  canAddFiles: boolean
}

/** The files on an appointment. In the browser it was booked in, its guest can add to them. */
export function BookingFiles({ bookingId, userId, hosts, canAddFiles }: BookingFilesProps) {
  const session = authClient.useSession()
  const isOwn = userId !== null && session.data?.user.id === userId
  return (
    <RecordFiles
      subjectType={schedulingSubjectTypes.booking}
      subjectId={bookingId}
      canChange={canAddFiles && isOwn}
      addLabel="Add file"
      nameOf={(id) => hosts.find((host) => host.userId === id)?.name ?? "you"}
    >
      {({ add, list }) => (
        <Card>
          <CardHeader>
            <h2>Files</h2>
            <CardDescription>Only you and {hostNames(hosts)} can open these</CardDescription>
            {add && <CardAction>{add}</CardAction>}
          </CardHeader>
          <CardContent>{list}</CardContent>
        </Card>
      )}
    </RecordFiles>
  )
}
