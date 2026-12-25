import { AlertDialog, AlertDialogDescription, AlertDialogFooter, AlertDialogTitle } from "@buildkitgg/shadcn"
import { createAlertManager } from "@buildkitgg/shadcn-alerts-manager"
import { baseUiComponents, createModalManager } from "@buildkitgg/shadcn-modals-manager"
import { createShadcnTheme, type ThemeInitScriptOptions } from "@buildkitgg/shadcn-theme"
import { ConfirmButton } from "./confirmations/ConfirmButton"
import { ConfirmContent } from "./confirmations/ConfirmContent"

/** The options the first-paint script reads the saved appearance with, the same as the theme's. */
export const themeOptions = {
  defaultTheme: "system",
  storage: "localStorage",
  storageKey: "better-booking-theme"
} satisfies ThemeInitScriptOptions

/** Light, dark or the system's appearance, saved in the browser. The root route starts it in the browser. */
export const theme = createShadcnTheme(themeOptions)

/** Confirmations, rendered once by the root route. */
export const modals = createModalManager({
  adapter: baseUiComponents({
    Button: ConfirmButton,
    Dialog: AlertDialog,
    DialogContent: ConfirmContent,
    DialogTitle: AlertDialogTitle,
    DialogDescription: AlertDialogDescription,
    DialogFooter: AlertDialogFooter
  })
})

/** Alerts that stay until they're dismissed or their cause is fixed, such as a change the server refused. */
export const alerts = createAlertManager()
