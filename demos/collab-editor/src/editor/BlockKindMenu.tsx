import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from "@buildkitgg/shadcn"
import type { Editor } from "@tiptap/react"
import { ChevronDownIcon, TypeIcon } from "lucide-react"
import { blockKinds, type BlockKind } from "./blocks"

interface BlockKindMenuProps {
  editor: Editor
  current: BlockKind
}

/** Says what kind of block the caret is in, and turns it into another. */
export function BlockKindMenu({ editor, current }: BlockKindMenuProps) {
  const turnInto = (name: string) =>
    blockKinds
      .find((kind) => kind.name === name)
      ?.apply(editor.chain().focus())
      .run()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<button type="button" className="format-button" aria-label={`Block: ${current.label}`} />}
      >
        <TypeIcon className="on-phone" />
        <span className="on-desktop">{current.label}</span>
        <ChevronDownIcon className="on-desktop format-more" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="machine"
        align="start"
        sideOffset={12}
        alignOffset={-6}
        data-page-tool
        finalFocus={() => editor.view.dom}
      >
        <DropdownMenuRadioGroup value={current.name} onValueChange={turnInto} aria-label="Block">
          {blockKinds.map(({ name, label, icon: Icon }) => (
            <DropdownMenuRadioItem key={name} value={name} closeOnClick>
              <Icon />
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
