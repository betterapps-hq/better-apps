import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from "@buildkitgg/shadcn"
import { useNavigate } from "@tanstack/react-router"
import { FileTextIcon } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { titleOf } from "../pages/page"
import { useSpace } from "../spaces/useSpace"
import { matchIn } from "./matchIn"
import { SearchContext } from "./SearchContext"

interface SearchProviderProps {
  children: ReactNode
}

/** The search over the space's pages, by their titles and words. Ctrl+K or ⌘K opens it from any screen. */
export function SearchProvider({ children }: SearchProviderProps) {
  const { pages } = useSpace()
  const navigate = useNavigate()
  const [isOpen, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const found = pages.flatMap((page) => {
    const match = matchIn(page, query)
    return match === null ? [] : [{ page, match }]
  })

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key === "k" && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey) {
        event.preventDefault()
        setOpen(true)
      }
    }
    window.addEventListener("keydown", press)
    return () => window.removeEventListener("keydown", press)
  }, [])

  const show = (open: boolean) => {
    setOpen(open)
    setQuery("")
  }

  return (
    <SearchContext value={() => setOpen(true)}>
      {children}
      <CommandDialog
        open={isOpen}
        onOpenChange={show}
        title="Search"
        description="Find a page by its title or its words."
        className="search"
      >
        <Command shouldFilter={false} label="Search">
          <CommandInput placeholder="Search pages" value={query} onValueChange={setQuery} />
          <CommandList>
            <CommandEmpty>No page has “{query}” in it.</CommandEmpty>
            <CommandGroup heading={query ? "Pages" : "Changed last"}>
              {found.map(({ page, match }) => (
                <CommandItem
                  key={page.id}
                  value={page.id}
                  onSelect={() => {
                    show(false)
                    void navigate({ to: "/pages/$pageId", params: { pageId: page.id } })
                  }}
                >
                  <FileTextIcon />
                  <span className="search-result">
                    <strong>{titleOf(page)}</strong>
                    <span>{match}</span>
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </CommandDialog>
    </SearchContext>
  )
}
