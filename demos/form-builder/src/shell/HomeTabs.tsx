import { Link, useMatchRoute } from "@tanstack/react-router"
import { FileTextIcon, GlobeIcon, UsersIcon } from "lucide-react"
import { useViewer } from "../session/useViewer"
import { TabIcon } from "./TabIcon"

/** Everything an organization has. Its domains are for the people who run it. */
export function HomeTabs() {
  const { isManager } = useViewer()
  const isNew = Boolean(useMatchRoute()({ to: "/new" }))
  return (
    <nav className="tabs" aria-label="Main">
      <Link to="/" className="tab" activeOptions={{ exact: true }} aria-current={isNew ? "page" : undefined}>
        <TabIcon icon={FileTextIcon} />
        Forms
      </Link>
      <Link to="/people" className="tab">
        <TabIcon icon={UsersIcon} />
        People
      </Link>
      {isManager && (
        <Link to="/domains" className="tab">
          <TabIcon icon={GlobeIcon} />
          Domains
        </Link>
      )}
    </nav>
  )
}
