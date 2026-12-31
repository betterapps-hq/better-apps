import { Button } from "@buildkitgg/shadcn"
import { CopyIcon, GlobeIcon, ScanIcon, ShareIcon } from "lucide-react"
import { shownAddress } from "../lib/addresses"
import { copyText } from "../lib/copyText"
import { sendLink } from "../lib/sendLink"
import { ChangeAddress } from "./ChangeAddress"
import { QrCode } from "./QrCode"

interface AddressPanelProps {
  formId: string
  name: string
  slug: string
  /** Where the form opens. */
  url: string
  /** Whether it was published just now. */
  isNew: boolean
  onShowCode: () => void
}

/** Where the form is, on top of the page. A phone shows its QR code there, and sends the address on. */
export function AddressPanel({ formId, name, slug, url, isNew, onShowCode }: AddressPanelProps) {
  const address = shownAddress(url)
  return (
    <section className={`share-address ${isNew ? "is-new" : ""}`}>
      <div className="share-address-heading">
        <h1 className="page-title">{isNew ? "Your form is open" : "Your form’s address"}</h1>
        <ChangeAddress formId={formId} slug={slug} />
      </div>
      {isNew && <p className="page-about">Send people this address, or print the poster.</p>}
      <div className="card address-card">
        <span className="address-code">
          <QrCode url={url} address={address} />
        </span>
        <GlobeIcon className="icon address-globe" />
        <strong className="address-text">
          {address.split("/").map((part, at) => (
            <span key={part}>{at > 0 ? `/${part}` : part}</span>
          ))}
        </strong>
        <Button className="address-copy" aria-label={`Copy ${address}`} onClick={() => void copyText(url, "Address")}>
          <CopyIcon />
          Copy
        </Button>
      </div>
      <div className="address-send">
        <Button className="button-on-stage is-filled" onClick={() => void sendLink(url, name)}>
          <ShareIcon />
          Send the link
        </Button>
        <Button className="button-on-stage" onClick={onShowCode}>
          <ScanIcon />
          Show the code
        </Button>
      </div>
    </section>
  )
}
