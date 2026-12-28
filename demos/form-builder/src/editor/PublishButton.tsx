import { Button, Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@buildkitgg/shadcn"
import { useState } from "react"
import { PublishList } from "./PublishList"
import { useFormDraft } from "./useFormDraft"
import { usePublish } from "./usePublish"

/** Publishes the form. Once people see one, it first lists what's different. */
export function PublishButton() {
  const { form, changes } = useFormDraft()
  const { isPending, checkReady, publishNow, drop } = usePublish()
  const [isOpen, setOpen] = useState(false)

  if (!form.published) {
    return (
      <Button aria-disabled={isPending} onClick={() => void publishNow()}>
        Publish
      </Button>
    )
  }
  if (changes.length === 0) {
    return null
  }
  const howMany = changes.length === 1 ? "1 change" : `${changes.length} changes`

  async function open(isOpening: boolean) {
    setOpen(isOpening && (await checkReady()))
  }

  async function finish(work: Promise<boolean>) {
    if (await work) {
      setOpen(false)
    }
  }

  return (
    <Popover open={isOpen} onOpenChange={(isOpening) => void open(isOpening)}>
      <PopoverTrigger render={<Button className="publish-button" />}>
        <span className="publish-words">Publish {howMany}</span>
        <span className="publish-short" aria-hidden="true">
          Publish
          <span className="publish-count">{changes.length}</span>
        </span>
      </PopoverTrigger>
      <PopoverContent align="end" alignOffset={-52} sideOffset={10} className="publish-popover is-sheet-on-phone">
        <PopoverTitle>Publish {howMany}?</PopoverTitle>
        <PublishList changes={changes} answers={form.answers} />
        <div className="publish-actions">
          <Button className="grow" aria-disabled={isPending} onClick={() => void finish(publishNow())}>
            Publish
          </Button>
          <Button variant="ghost" className="button-quiet" onClick={() => setOpen(false)}>
            Not yet
          </Button>
        </div>
        <button type="button" className="text-link is-quiet" onClick={() => void finish(drop())}>
          Drop {["the change", "both changes"][changes.length - 1] ?? "all changes"}
        </button>
      </PopoverContent>
    </Popover>
  )
}
