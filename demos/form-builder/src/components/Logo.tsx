import { initials } from "../lib/words"

interface LogoProps {
  name: string
  logoUrl: string | null
  className?: string
}

/** An organization's logo, or its initials. Its name always stands beside it, so assistive technology skips it. */
export function Logo({ name, logoUrl, className = "" }: LogoProps) {
  return (
    <span className={`avatar logo ${className}`} data-letters={logoUrl ? undefined : ""} aria-hidden="true">
      {logoUrl ? <img src={logoUrl} alt="" /> : initials(name)}
    </span>
  )
}
