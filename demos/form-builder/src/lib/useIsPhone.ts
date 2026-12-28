import { useMediaQuery } from "@mantine/hooks"

/** Whether the window is as narrow as a phone's, where dialogs and menus come up from the bottom. */
export const useIsPhone = (): boolean => useMediaQuery("(max-width: 47.99rem)", false)
