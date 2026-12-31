import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@buildkitgg/shadcn"
import { useNavigate } from "@tanstack/react-router"
import { EllipsisIcon, LinkIcon, Trash2Icon } from "lucide-react"
import { copyText } from "../lib/copyText"
import { useAction } from "../lib/useAction"
import { titleOf } from "../pages/page"
import { deletePage } from "../pages/pages.functions"
import { useSpace } from "../spaces/useSpace"
import { useSpaceRoom } from "../spaces/useSpaceRoom"
import { modals } from "../ui"

interface PageMenuProps {
  pageId: string
}

/** What someone can do with a page as a whole. */
export function PageMenu({ pageId }: PageMenuProps) {
  const { pages } = useSpace()
  const { announce } = useSpaceRoom()
  const { run } = useAction()
  const navigate = useNavigate()
  const page = pages.find(({ id }) => id === pageId)

  async function remove() {
    const isSure = await modals.confirm({
      title: `Delete “${page ? titleOf(page) : "this page"}”?`,
      description: "It’s gone for everyone in the space, with its comments. You can’t undo this.",
      confirmLabel: "Delete page"
    })
    if (!isSure) {
      return
    }
    const removed = await run(
      async () => {
        const outcome = await deletePage({ data: { pageId } })
        if (outcome.ok) {
          // Before the lists load again without it, or this screen would say it's gone.
          await navigate({ to: "/" })
        }
        return outcome
      },
      { done: "Page deleted" }
    )
    if (removed) {
      announce()
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="More" />}>
        <EllipsisIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={10} className="machine">
        <DropdownMenuItem onClick={() => void copyText(`${window.location.origin}/pages/${pageId}`, "Link")}>
          <LinkIcon />
          Copy link to page
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void remove()}>
          <Trash2Icon />
          Delete page
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
