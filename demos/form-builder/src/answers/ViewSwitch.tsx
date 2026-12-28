import { usePreference } from "@buildkitgg/react-preferences"
import { ToggleGroup, ToggleGroupItem } from "@buildkitgg/shadcn"
import { createRouterAdapter, useRouteTabs } from "@buildkitgg/tanstack-router"
import { useRouter } from "@tanstack/react-router"
import { ChartBarIcon, Rows3Icon, Table2Icon, type LucideIcon } from "lucide-react"
import { useState } from "react"
import { preferences, type AnswersView } from "../lib/preferences"

const views = [
  { id: "list", title: "List", icon: Rows3Icon },
  { id: "table", title: "Table", icon: Table2Icon },
  { id: "charts", title: "Charts", icon: ChartBarIcon }
] as const satisfies { id: AnswersView; title: string; icon: LucideIcon }[]

/** Shows answers as a list, a table or charts. The address says which, and the browser keeps it for next time. */
export function ViewSwitch({ formId }: { formId: string }) {
  const router = useRouter()
  const [adapter] = useState(() => createRouterAdapter(router))
  const [, setLastView] = usePreference(preferences, "answersView")
  // An address without a view matches the list, so it's compared last.
  const { activeTab = "list", select } = useRouteTabs(adapter, {
    tabs: views.toReversed().map(({ id }) => ({
      id,
      route: adapter.route({
        to: "/forms/$formId/answers",
        params: { formId },
        search: ({ search }: { search?: string | undefined }) => ({
          ...(id === "charts" || !search ? {} : { search }),
          view: id === "list" ? undefined : id
        })
      })
    }))
  })
  return (
    <ToggleGroup
      className="view-switch"
      aria-label="Show answers as"
      value={[activeTab]}
      onValueChange={([picked]) => {
        const view = views.find(({ id }) => id === picked)
        if (view) {
          setLastView(view.id)
          void select(view.id)
        }
      }}
    >
      {views.map(({ id, title, icon: Icon }) => (
        <ToggleGroupItem key={id} value={id} className={`is-${id}`}>
          <Icon />
          {title}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
