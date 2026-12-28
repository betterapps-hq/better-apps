import { usePreference } from "@buildkitgg/react-preferences"
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger
} from "@buildkitgg/shadcn"
import { Columns3Icon } from "lucide-react"
import { preferences } from "../lib/preferences"
import type { Question } from "../questions/question"
import { fromColumn, shownColumns } from "./columns"

/** Picks what the table shows. The browser keeps it. */
export function ColumnsMenu({ questions }: { questions: readonly Question[] }) {
  const [picked = {}, setPicked] = usePreference(preferences, "columns")
  const { columns, isFromShown } = shownColumns(questions, picked)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" className="button-line" />}>
        <Columns3Icon />
        Columns
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="columns-menu">
        {columns.map(({ question: { id, title }, isShown }) => (
          <DropdownMenuCheckboxItem
            key={id}
            checked={isShown}
            onCheckedChange={(isOn) => setPicked({ ...picked, [id]: isOn })}
          >
            <span className="one-line">{title}</span>
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuCheckboxItem
          checked={isFromShown}
          onCheckedChange={(isOn) => setPicked({ ...picked, [fromColumn]: isOn })}
        >
          Came from
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
