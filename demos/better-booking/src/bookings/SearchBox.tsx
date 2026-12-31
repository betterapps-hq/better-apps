import { InputGroup, InputGroupAddon, InputGroupInput } from "@buildkitgg/shadcn"
import { useDebouncedCallback } from "@mantine/hooks"
import { SearchIcon } from "lucide-react"
import { useEffect, useRef } from "react"

interface SearchBoxProps {
  label: string
  /** The words in the address. */
  words: string
  onSearch: (words: string) => void
}

/** A search that lives in the address. The address follows the box a moment later, so the box keeps its own text. */
export function SearchBox({ label, words, onSearch }: SearchBoxProps) {
  const ref = useRef<HTMLInputElement>(null)
  const search = useDebouncedCallback(onSearch, 250)

  // Catches up when something else changes the address, such as a link in the sidebar.
  useEffect(() => {
    const input = ref.current
    if (input && input !== document.activeElement) {
      input.value = words
    }
  }, [words])

  return (
    <InputGroup className="bookings-search">
      <InputGroupAddon>
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput
        ref={ref}
        type="search"
        placeholder={label}
        aria-label={label}
        defaultValue={words}
        onChange={(event) => search(event.target.value)}
      />
    </InputGroup>
  )
}
