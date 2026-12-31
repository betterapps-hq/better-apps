import { useIntersection } from "@mantine/hooks"
import type { ReactNode } from "react"
import { formColors } from "../brand/formColors"
import { Logo } from "../components/Logo"
import type { FormContent } from "../forms/formContent"
import type { FormBrand } from "../server/publicForm.server"
import { FormFooter } from "./FormFooter"
import { useBodyColors } from "./useBodyColors"

interface FormPageProps {
  content: Pick<FormContent, "name" | "description" | "color">
  coverUrl: string | null
  brand: FormBrand
  /** Whether a phone shows only the name and a strip of the cover, such as after it's sent. */
  isSlim?: boolean
  /** Shows at the top of a phone once the form's name is out of sight. */
  progress?: ReactNode
  /** How the answer is doing, over the whole width. */
  bar?: ReactNode
  /** Whether it's drawn inside another page, which has a main part of its own. */
  isPreview?: boolean
  children: ReactNode
}

/** A form's page: its name, words and cover in its color, next to or above the sheet. */
export function FormPage({
  content: { name, description, color },
  coverUrl,
  brand,
  isSlim = false,
  progress,
  bar,
  isPreview = false,
  children
}: FormPageProps) {
  const { ref, entry } = useIntersection()
  useBodyColors(isPreview ? null : (color ?? brand.color))
  const isPast = entry ? !entry.isIntersecting : false
  const Main = isPreview ? "div" : "main"
  return (
    <div
      className={`form-page form-colors ${isPreview ? "" : "form-page-root"}`}
      style={formColors(color ?? brand.color)}
    >
      <div className="form-layout">
        <header ref={ref} className={`form-side ${isSlim ? "is-slim" : ""}`}>
          <div className="form-side-words">
            <p className="form-by">
              <Logo name={brand.name} logoUrl={brand.logoUrl} />
              {brand.name}
            </p>
            <h1 className={`form-title ${name ? "" : "is-missing"}`}>{name || "Give your form a name"}</h1>
            {description && <p className="form-about">{description}</p>}
          </div>
          {coverUrl && <img className="form-cover" src={coverUrl} alt="" />}
        </header>
        <Main className="form-main" {...(isPreview ? {} : { id: "main", tabIndex: -1 })}>
          {((progress && isPast) || bar) && (
            <div className="form-notes">
              {isPast && progress}
              {bar}
            </div>
          )}
          {children}
          <FormFooter brand={brand} />
        </Main>
      </div>
    </div>
  )
}
