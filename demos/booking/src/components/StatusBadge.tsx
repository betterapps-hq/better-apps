import { Badge } from "@buildkitgg/shadcn"
import type { ReactNode } from "react"

interface StatusBadgeProps {
  tone: "brand" | "neutral" | "warning" | "destructive"
  children: ReactNode
}

export function StatusBadge({ tone, children }: StatusBadgeProps) {
  return (
    <Badge
      variant={tone === "destructive" ? "destructive" : "secondary"}
      className={tone === "brand" || tone === "warning" ? `badge-${tone}` : undefined}
    >
      {children}
    </Badge>
  )
}
