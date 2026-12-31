import { use } from "react"
import { SearchContext } from "./SearchContext"

/** Opens the search, as Ctrl+K does. */
export const useSearch = () => use(SearchContext)
