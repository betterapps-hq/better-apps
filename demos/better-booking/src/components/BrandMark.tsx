import { CalendarCheckIcon } from "lucide-react"

interface BrandMarkProps {
  size?: "sm" | "default"
}

export function BrandMark({ size = "default" }: BrandMarkProps) {
  return (
    <span className="brand-mark" data-size={size} aria-hidden="true">
      <CalendarCheckIcon />
    </span>
  )
}
