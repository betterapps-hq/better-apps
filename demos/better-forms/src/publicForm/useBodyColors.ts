import { useEffect } from "react"
import { formColors } from "../brand/formColors"

/** Gives what opens over the page, such as a calendar, the form's color too. `null` leaves the page as it is. */
export function useBodyColors(color: string | null): void {
  useEffect(() => {
    if (!color) {
      return undefined
    }
    const { body } = document
    const colors = Object.entries(formColors(color))
    body.classList.add("form-colors")
    for (const [name, value] of colors) {
      body.style.setProperty(name, String(value))
    }
    return () => {
      body.classList.remove("form-colors")
      for (const [name] of colors) {
        body.style.removeProperty(name)
      }
    }
  }, [color])
}
