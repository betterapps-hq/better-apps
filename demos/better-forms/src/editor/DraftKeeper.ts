import type { FormContent } from "../forms/formContent"

export interface DraftState {
  draft: FormContent
  /** Whether what's on the page is also on the server. */
  status: "saved" | "saving" | "failed"
  /** Why it couldn't be saved. */
  error: Error | null
}

interface KeptDraft {
  draft: FormContent
  updatedAt: Date
}

type Keep = (draft: FormContent, basedOn: Date) => Promise<Date>

/** How long to wait for the next letter before saving. */
const pause = 600

/**
 * Holds a form's draft while someone works on it, and saves it a moment after each change. Only one save is on its way
 * at a time, since each is based on the one before.
 */
export class DraftKeeper {
  readonly #keep: Keep
  readonly #listeners = new Set<() => void>()
  #state: DraftState
  #basedOn: Date
  #isChanged = false
  #timer: ReturnType<typeof setTimeout> | undefined
  #saving: Promise<boolean> | null = null

  constructor({ draft, updatedAt }: KeptDraft, keep: Keep) {
    this.#state = { draft, status: "saved", error: null }
    this.#basedOn = updatedAt
    this.#keep = keep
  }

  readonly getState = (): DraftState => this.#state

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  readonly change = (update: (draft: FormContent) => FormContent): void => {
    const draft = update(this.#state.draft)
    if (draft === this.#state.draft) {
      return
    }
    this.#isChanged = true
    this.#set({ ...this.#state, draft, status: "saving" })
    clearTimeout(this.#timer)
    this.#timer = setTimeout(() => void this.save(), pause)
  }

  /** Saves what isn't yet, and gives back whether everything is. */
  readonly save = async (): Promise<boolean> => {
    clearTimeout(this.#timer)
    this.#saving ??= this.#saveAll().finally(() => {
      this.#saving = null
    })
    return this.#saving
  }

  /** Takes what the server has, unless someone here is ahead of it. */
  readonly take = ({ draft, updatedAt }: KeptDraft): void => {
    if (!this.#isChanged && !this.#saving && updatedAt > this.#basedOn) {
      this.#basedOn = updatedAt
      this.#set({ draft, status: "saved", error: null })
    }
  }

  async #saveAll(): Promise<boolean> {
    while (this.#isChanged) {
      this.#isChanged = false
      this.#set({ ...this.#state, status: "saving", error: null })
      try {
        this.#basedOn = await this.#keep(this.#state.draft, this.#basedOn)
      } catch (error) {
        this.#isChanged = true
        this.#set({
          ...this.#state,
          status: "failed",
          error: error instanceof Error ? error : new Error(String(error))
        })
        return false
      }
    }
    this.#set({ ...this.#state, status: "saved", error: null })
    return true
  }

  #set(state: DraftState): void {
    this.#state = state
    for (const listener of this.#listeners) {
      listener()
    }
  }
}
