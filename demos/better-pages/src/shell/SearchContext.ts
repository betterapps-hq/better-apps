import { createContext } from "react"

/** Opens the search over everything in the space. */
export const SearchContext = createContext<() => void>(() => undefined)
