import { useMediaQuery } from "@mantine/hooks"

/** Whether the window has room for one side of a page at a time, instead of both next to each other. */
export const useIsNarrow = (): boolean => useMediaQuery("(max-width: 63.99rem)", false)
