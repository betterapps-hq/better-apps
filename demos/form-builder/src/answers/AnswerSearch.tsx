import { Button, InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@buildkitgg/shadcn"
import { useDebouncedCallback } from "@mantine/hooks"
import { useNavigate } from "@tanstack/react-router"
import { SearchIcon, XIcon } from "lucide-react"
import { useRef, useState } from "react"

/** Finds answers by any of their words, while someone types. */
export function AnswerSearch({ search = "" }: { search: string | undefined }) {
  const navigate = useNavigate({ from: "/forms/$formId/answers" })
  const [typed, setTyped] = useState(search)
  const [isShown, setShown] = useState(search !== "")
  const input = useRef<HTMLInputElement>(null)
  const find = useDebouncedCallback(
    (words: string) =>
      void navigate({
        search: ({ view }) => ({ view, search: words.trim() || undefined }),
        replace: true,
        resetScroll: false
      }),
    200
  )

  function type(words: string) {
    setTyped(words)
    find(words)
  }

  function clear() {
    type("")
    find.flush()
    input.current?.focus()
  }

  return (
    <>
      <Button
        variant="ghost"
        className="button-quiet button-icon answer-search-button"
        aria-label="Search answers"
        aria-expanded={isShown}
        onClick={() => {
          setShown(!isShown)
          setTimeout(() => input.current?.focus())
        }}
      >
        <SearchIcon />
      </Button>
      <InputGroup className={`answer-search ${isShown ? "is-shown" : ""}`}>
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          ref={input}
          type="search"
          aria-label="Search answers"
          placeholder="Search answers"
          value={typed}
          onChange={(event) => type(event.target.value)}
        />
        {typed && (
          <InputGroupAddon align="inline-end">
            <InputGroupButton size="icon-xs" aria-label="Clear the search" onClick={clear}>
              <XIcon />
            </InputGroupButton>
          </InputGroupAddon>
        )}
      </InputGroup>
    </>
  )
}
