import { toast } from "@buildkitgg/shadcn"

/** Says that something is done, such as "Changes saved". */
export function announce(title: string): void {
  toast.add({ title, timeout: 4000 })
}
