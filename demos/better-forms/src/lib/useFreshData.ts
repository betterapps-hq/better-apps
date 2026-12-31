import { useDocumentVisibility, useInterval } from "@mantine/hooks"
import { useRouter } from "@tanstack/react-router"
import { getPulse } from "./pulse.functions"

/** Loads the page's data again once something changed, so new answers show by themselves while someone looks. */
export function useFreshData(pulse: string, formId?: string): void {
  const router = useRouter()
  const isVisible = useDocumentVisibility() === "visible"
  useInterval(
    async () => {
      if (!isVisible) {
        return
      }
      // Without a connection the next one asks again.
      const now = await getPulse({ data: { formId } }).catch(() => pulse)
      if (now !== pulse) {
        await router.invalidate()
      }
    },
    5000,
    { autoInvoke: true }
  )
}
