import { toast } from "@buildkitgg/shadcn"

/** Copies something, and says so. `what` starts the sentence, such as "Secret". */
export async function copy(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast.add({ title: `${what} copied`, timeout: 3000 })
  } catch {
    toast.add({ title: `Couldn’t copy the ${what}. Select it and copy it instead.`, timeout: 5000 })
  }
}
