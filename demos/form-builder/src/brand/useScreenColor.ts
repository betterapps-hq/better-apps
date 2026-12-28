import { useMounted } from "@mantine/hooks"
import { readColor } from "./color"

declare global {
  interface Window {
    /** Not in every browser yet. */
    EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> }
  }
}

/** Picks a color from anywhere on the screen, in the browsers that can. */
export function useScreenColor() {
  const isMounted = useMounted()

  /** Gives back `null` when someone changes their mind. */
  async function pick(): Promise<string | null> {
    if (!window.EyeDropper) {
      return null
    }
    try {
      return readColor((await new window.EyeDropper().open()).sRGBHex)
    } catch {
      return null
    }
  }

  return { isSupported: isMounted && "EyeDropper" in window, pick }
}
