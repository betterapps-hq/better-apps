import { Button, FieldError } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { ChevronLeftIcon } from "lucide-react"
import { refusalWords } from "../lib/refusalWords"
import { ExampleHeader } from "../organization/ExampleHeader"
import { ExampleStage } from "../organization/ExampleStage"
import { useExample } from "../organization/useExample"
import { useViewer } from "../session/useViewer"
import { BrandExamples } from "./BrandExamples"
import { ColorCircles } from "./ColorCircles"
import { ExactColor } from "./ExactColor"
import { LogoCard } from "./LogoCard"
import { LogoColors } from "./LogoColors"
import { ReadableNote } from "./ReadableNote"
import { useBrandDraft } from "./useBrandDraft"

/** The organization's logo and color, and what people will see with them. */
export function BrandPage() {
  const { organization } = useViewer()
  const { inBrandColor, site } = useExample()
  const { draft, isChanged, isSaving, writeError, pickColor, addLogo, removeLogo, save } = useBrandDraft(inBrandColor)
  const { color, logo, logoColors } = draft
  const brand = { ...organization, color, logoUrl: logo?.url ?? null }
  return (
    <div className="sides brand-editor">
      <main id="main" className="side-work" tabIndex={-1}>
        <div className="brand-top">
          <Link to="/settings" className="back-link" aria-label="Organization settings">
            <ChevronLeftIcon className="icon" />
            <span className="only-computer">Organization settings</span>
          </Link>
          <h1 className="page-title">Your brand</h1>
          <p className="page-about">Your forms and posters use it. A form can still have its own color.</p>
        </div>
        <ExampleHeader brand={brand} />
        <LogoCard logo={logo} onAdd={(uploaded, file) => void addLogo(uploaded, file)} onRemove={removeLogo} />
        <div className="card brand-colors">
          {logoColors.length > 0 ? (
            <LogoColors colors={logoColors} value={color} onPick={pickColor} />
          ) : (
            <div className="stack gap-2">
              <h2 className="setting-title">{logo ? "Pick a color" : "Or pick a color"}</h2>
              <ColorCircles label="Color" value={color} onPick={pickColor} />
            </div>
          )}
          <ExactColor value={color} onPick={pickColor} />
          <ReadableNote color={color} />
        </div>
        {writeError && <FieldError role="alert">{refusalWords(writeError)}</FieldError>}
        <div className="brand-save">
          <Button
            disabled={!isChanged}
            focusableWhenDisabled
            aria-disabled={isSaving || !isChanged}
            onClick={() => void save()}
          >
            {isSaving ? "Saving" : "Save changes"}
          </Button>
          <p className="muted">
            Forms change as soon as you save. <span className="only-computer">Ones with their own color keep it.</span>
          </p>
        </div>
      </main>
      <ExampleStage
        title={isChanged ? "What people will see" : "What people see"}
        site={site}
        brand={brand}
        isInBrand
        className="is-short"
      >
        <BrandExamples brand={brand} site={site} />
      </ExampleStage>
    </div>
  )
}
