import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@buildkitgg/shadcn"
import { useNavigate, useRouter } from "@tanstack/react-router"
import {
  CopyIcon,
  DownloadIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  EyeIcon,
  LinkIcon,
  LockIcon,
  LockOpenIcon,
  Trash2Icon
} from "lucide-react"
import { useState } from "react"
import { PlainLink } from "../components/PlainLink"
import { DeleteDialog } from "../dialogs/DeleteDialog"
import { announce } from "../lib/announce"
import { copyText } from "../lib/copyText"
import { useAction } from "../lib/useAction"
import { useRefusal } from "../lib/useRefusal"
import { count } from "../lib/words"
import type { FormSummary } from "../server/forms.server"
import { useViewer } from "../session/useViewer"
import { CloseFormDialog } from "../share/CloseFormDialog"
import { copyForm, removeForm, takeAnswers } from "./forms.functions"

interface FormMenuProps {
  form: Pick<FormSummary, "id" | "name" | "status" | "address" | "answers">
  /** Shows the form with what isn't published yet, where there's no room for it beside the editor. */
  onPreview?: () => void
}

/** Everything that can be done with a form as a whole. */
export function FormMenu({ form, onPreview }: FormMenuProps) {
  const { id, status, address, answers } = form
  const name = form.name || "Untitled form"
  const { isManager } = useViewer()
  const router = useRouter()
  const navigate = useNavigate()
  const [open, setOpen] = useState<"close" | "delete" | null>(null)
  const { writeError, run } = useAction()
  useRefusal(writeError)

  async function duplicate() {
    await run(async () => {
      const formId = await copyForm({ data: { formId: id } })
      await navigate({ to: "/forms/$formId/questions", params: { formId } })
    })
  }

  async function reopen() {
    if (await run(() => takeAnswers({ data: { formId: id } }), "The form is open again")) {
      await router.invalidate({ sync: true })
    }
  }

  async function remove() {
    await removeForm({ data: { formId: id } })
    setOpen(null)
    announce(`“${name}” is deleted`)
    await navigate({ to: "/" })
    await router.invalidate({ sync: true })
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" className="button-quiet button-icon" aria-label={`More for ${name}`} />}
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="is-sheet-on-phone">
          <p className="menu-title">{name}</p>
          {onPreview && (
            <DropdownMenuItem onClick={onPreview}>
              <EyeIcon />
              See it with your changes
            </DropdownMenuItem>
          )}
          {address && (
            <>
              <DropdownMenuItem render={<PlainLink href={address} target="_blank" rel="noreferrer" />}>
                <ExternalLinkIcon />
                See the form
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void copyText(address, "Link")}>
                <LinkIcon />
                Copy its link
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem onClick={() => void duplicate()}>
            <CopyIcon />
            Duplicate
          </DropdownMenuItem>
          {answers > 0 && (
            <DropdownMenuItem render={<PlainLink href={`/forms/${id}/answers.csv`} download />}>
              <DownloadIcon />
              Download spreadsheet
            </DropdownMenuItem>
          )}
          {status === "open" && (
            <DropdownMenuItem onClick={() => setOpen("close")}>
              <LockIcon />
              Close the form
            </DropdownMenuItem>
          )}
          {status === "closed" && (
            <DropdownMenuItem onClick={() => void reopen()}>
              <LockOpenIcon />
              Open it again
            </DropdownMenuItem>
          )}
          {isManager && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setOpen("delete")}>
                <Trash2Icon />
                Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {open === "close" && <CloseFormDialog form={{ ...form, name }} onClose={() => setOpen(null)} />}
      {open === "delete" && (
        <DeleteDialog
          title={`Delete “${name}”`}
          about={
            answers > 0
              ? `This deletes the form and its ${count(answers, "answer")}, with their files, for good. Its links stop working.`
              : "This deletes the form for good. Its links stop working."
          }
          name={name}
          label="Type the form’s name to delete it"
          action="Delete the form"
          onDelete={remove}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}
