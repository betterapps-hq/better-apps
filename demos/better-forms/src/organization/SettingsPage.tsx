import { Button, buttonVariants } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { useState } from "react"
import { Logo } from "../components/Logo"
import { DeleteDialog } from "../dialogs/DeleteDialog"
import { count } from "../lib/words"
import { useViewer } from "../session/useViewer"
import { ExampleStage } from "./ExampleStage"
import { removeOrganization } from "./organization.functions"
import { SettingsForm } from "./SettingsForm"
import { useExample } from "./useExample"

/** What deleting an organization does. */
function whatGoes(forms: number, people: number): string {
  const losing = people === 1 ? "you lose" : `${people === 2 ? "both people" : `all ${people} people`} lose`
  if (forms === 0) {
    return `It has no forms yet. Once it’s gone, ${losing} access.`
  }
  return `Its ${count(forms, "form")}, and every answer and photo, will be gone for good. Links and posters stop working, and ${losing} access.`
}

/** What an organization is called, how people reach it, and the end of it. */
export function SettingsPage() {
  const { organization, organizations, isOwner } = useViewer()
  const { forms, site } = useExample()
  const [typed, setTyped] = useState<{ name: string; privacyUrl: string | null } | null>(null)
  const [isDeleting, setDeleting] = useState(false)
  const { orgId, name, color, logoUrl } = organization
  const people = organizations.find(({ id }) => id === orgId)?.people ?? 1

  async function remove() {
    await removeOrganization()
    // A full load, so nothing of it stays in the browser.
    window.location.assign("/")
  }

  return (
    <div className="sides">
      <main id="main" className="side-work settings-page" tabIndex={-1}>
        <h1 className="page-title">Organization settings</h1>
        <div className="card settings-card">
          <div className="settings-brand">
            <Logo name={name} logoUrl={logoUrl} />
            <div className="grow">
              <h2>Logo and color</h2>
              <p className="muted small">On your forms and posters</p>
            </div>
            <span className="settings-color">
              <span className="swatch" style={{ background: color }} aria-hidden="true" />
              {color.toUpperCase()}
            </span>
            <Link to="/brand" className={buttonVariants({ variant: "outline", className: "button-line button-sm" })}>
              Change them
            </Link>
          </div>
          <SettingsForm organization={organization} onChange={setTyped} />
        </div>
        {isOwner && (
          <div className="card settings-delete">
            <div className="grow">
              <h2>Delete {name}</h2>
              <p className="muted small">
                {forms === 0 ? "Its people lose access." : `Its ${count(forms, "form")} and every answer go with it.`}
              </p>
            </div>
            <Button variant="ghost" className="button-bad" onClick={() => setDeleting(true)}>
              Delete
            </Button>
          </div>
        )}
      </main>
      <ExampleStage title="What people see" site={site} brand={{ ...organization, ...typed }} />
      {isDeleting && (
        <DeleteDialog
          title={`Delete ${name}?`}
          about={whatGoes(forms, people)}
          name={name}
          label="Type the organization’s name to delete it"
          action="Delete the organization"
          onDelete={remove}
          onClose={() => setDeleting(false)}
        />
      )}
    </div>
  )
}
