import type { ReactNode } from "react"
import { formColors } from "../brand/formColors"
import { Logo } from "../components/Logo"
import type { FormBrand } from "../server/publicForm.server"
import { FormFooter } from "./FormFooter"

interface BrandedPageProps {
  brand: FormBrand
  children: ReactNode
}

/** An organization's page without a form on it. */
export function BrandedPage({ brand, children }: BrandedPageProps) {
  return (
    <div className="form-colors brand-page" style={formColors(brand.color)}>
      <header className="brand-bar">
        <Logo name={brand.name} logoUrl={brand.logoUrl} />
        {brand.name}
      </header>
      <main id="main" className="brand-main" tabIndex={-1}>
        {children}
      </main>
      <FormFooter brand={brand} />
    </div>
  )
}
