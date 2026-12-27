import { Button, Drawer, DrawerContent, DrawerTitle, Tabs, TabsList, TabsTrigger } from "@buildkitgg/shadcn"
import { XIcon } from "lucide-react"
import type { ReactNode } from "react"
import { useOpenedOnPhone } from "../editor/useIsPhone"
import { NewThread } from "./NewThread"
import { ThreadList } from "./ThreadList"
import type { CommentStatus, PageComments } from "./usePageComments"

interface CommentsPanelProps {
  comments: PageComments
}

/** The page's comments, beside it, or in a sheet over it on a phone. */
export function CommentsPanel({ comments }: CommentsPanelProps) {
  const isPhone = useOpenedOnPhone(comments.isOpen)
  if (isPhone) {
    return (
      <Drawer open={comments.isOpen} onOpenChange={(open) => !open && comments.close()} showSwipeHandle>
        <DrawerContent className="comments-sheet">
          <PanelContent comments={comments} title={<DrawerTitle>Comments</DrawerTitle>} />
        </DrawerContent>
      </Drawer>
    )
  }
  return (
    comments.isOpen && (
      <aside className="comments-panel" aria-label="Comments">
        <PanelContent comments={comments} title={<h2>Comments</h2>} />
      </aside>
    )
  )
}

interface PanelContentProps extends CommentsPanelProps {
  title: ReactNode
}

function PanelContent({ comments, title }: PanelContentProps) {
  const { status, openCount, resolvedCount, draft } = comments
  return (
    <>
      <header className="comments-header">
        {title}
        <Tabs value={status} onValueChange={(picked) => comments.show(picked as CommentStatus)}>
          <TabsList aria-label="Which comments">
            <TabsTrigger value="open">
              Open <span className="tab-count">{openCount}</span>
            </TabsTrigger>
            <TabsTrigger value="resolved">
              Resolved <span className="tab-count">{resolvedCount}</span>
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <Button variant="ghost" size="icon" aria-label="Close comments" onClick={comments.close}>
          <XIcon />
        </Button>
      </header>
      <div className="comments-scroll">
        {draft && <NewThread key={draft.quote} words={draft} comments={comments} />}
        <ThreadList comments={comments} />
      </div>
    </>
  )
}
