import { useNavigate } from "@tanstack/react-router"
import { useAction } from "../lib/useAction"
import { useSpaceRoom } from "../spaces/useSpaceRoom"
import { createPage } from "./pages.functions"

/** Starts a page and opens it. */
export function useCreatePage() {
  const { isBusy, run } = useAction()
  const { announce } = useSpaceRoom()
  const navigate = useNavigate()

  async function create() {
    const made = await run(createPage)
    if (made) {
      announce()
      await navigate({ to: "/pages/$pageId", params: { pageId: made.value } })
    }
  }

  return { isBusy, create }
}
