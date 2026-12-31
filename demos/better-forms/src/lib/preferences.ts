import { createPreferences } from "@buildkitgg/react-preferences"

export type AnswersView = "list" | "table" | "charts"

/** How someone likes to look at things, saved in their browser. */
interface Preferences {
  /** What the preview beside the editor is drawn on. */
  preview: "phone" | "computer"
  /** How answers open. */
  answersView: AnswersView
  /** The columns turned on or off in the table of answers, by question. */
  columns: Record<string, boolean>
}

export const preferences = createPreferences<Preferences>({
  defaults: { preview: "phone", answersView: "list", columns: {} },
  storage: "localStorage",
  key: "better-forms"
})
