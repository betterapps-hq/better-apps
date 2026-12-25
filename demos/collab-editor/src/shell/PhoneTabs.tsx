import { Link } from "@tanstack/react-router"
import { AtSignIcon, HouseIcon, SearchIcon } from "lucide-react"
import { Face } from "../people/Face"
import { useSpace } from "../spaces/useSpace"
import { useSearch } from "./useSearch"

/** The screens of the space at the bottom of a phone, where the sidebar has no room. */
export function PhoneTabs() {
  const { viewer, mentions } = useSpace()
  const openSearch = useSearch()
  const newMentions = mentions.filter(({ isNew }) => isNew).length
  return (
    <nav className="phone-tabs" aria-label="Main">
      <Link to="/">
        <HouseIcon />
        Home
      </Link>
      <button type="button" onClick={openSearch}>
        <SearchIcon />
        Search
      </button>
      <Link to="/mentions">
        <AtSignIcon />
        <span>
          Mentions {newMentions > 0 && <strong>{newMentions}</strong>}
          {newMentions > 0 && <span className="visually-hidden"> new</span>}
        </span>
      </Link>
      <Link to="/you">
        <Face person={{ userId: viewer.id, name: viewer.name }} size="xs" />
        You
      </Link>
    </nav>
  )
}
