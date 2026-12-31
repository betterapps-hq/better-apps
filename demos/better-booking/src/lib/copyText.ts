import { toast } from "@buildkitgg/shadcn"

/** Copies text and says so, such as "Link copied". */
export async function copyText(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast.add({ title: `${what} copied`, timeout: 3000 })
  } catch {
    toast.add({ title: `Couldn’t copy it. Here it is: ${text}`, timeout: 10_000 })
  }
}
