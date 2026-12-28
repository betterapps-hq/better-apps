import { BetterAppsError } from "better-apps"

/** What a call was refused with: its code, and which fields of the input it's about. */
export async function refusal(work: Promise<unknown>): Promise<{ code: string; message: string; paths: unknown[] }> {
  try {
    await work
  } catch (error) {
    if (error instanceof BetterAppsError) {
      return { code: error.code, message: error.message, paths: (error.issues ?? []).map(({ path }) => path) }
    }
    throw error
  }
  return { code: "NONE", message: "", paths: [] }
}

export const codeOf = async (work: Promise<unknown>): Promise<string> => (await refusal(work)).code
