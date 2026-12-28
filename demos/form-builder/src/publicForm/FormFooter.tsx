import { homeAddress } from "../lib/addresses"
import type { FormBrand } from "../server/publicForm.server"

/** Who the form is from and what happens with an answer. The links go to the app, also from an organization's domain. */
export function FormFooter({ brand: { name, privacyUrl } }: { brand: FormBrand }) {
  return (
    <footer className="form-footer">
      {privacyUrl && (
        <a className="text-link" href={privacyUrl} target="_blank" rel="noreferrer">
          {name} privacy
        </a>
      )}
      <a className="text-link" href={homeAddress("/privacy")} target="_blank" rel="noreferrer">
        Better Forms privacy
      </a>
      <span className="made-with">
        Made with{" "}
        <a href={homeAddress("/sign-up")} target="_blank" rel="noreferrer">
          Better Forms
        </a>
      </span>
    </footer>
  )
}
