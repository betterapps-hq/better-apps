import { type ShortLink } from "@better-apps/short-links/react"
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  Switch,
  toast,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from "@buildkitgg/shadcn"
import { CopyIcon, Share2Icon, Trash2Icon } from "lucide-react"
import { useId, useState } from "react"
import { formatTime, plural, shownAddress } from "./format"
import { LinkActivity } from "./link-activity"
import { shortLinksRepository } from "./repositories"
import { modals } from "./ui"
import { useTeamMember } from "./viewer"

/** What a failed call says, for a toast. */
const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Try again in a moment.")

/** Who a new link opens the invoice for: only its organization, anyone who has the link, or anyone, to comment too. */
type Access = "organization" | "view" | "comment"

/**
 * The short links to an invoice, in a dialog. An owner sees all of them, and anyone else the ones they made: make one,
 * optionally for anyone who has it to see the invoice or comment on it, copy it, turn it off or on, and delete it. Each
 * shows how often it was opened, and the links' activity shows where they were opened.
 */
export function ShareInvoice({ invoiceId, number }: { invoiceId: string; number: string }) {
  const subject = { subjectType: "invoice", subjectId: invoiceId } as const
  const { links, state, error, cursor, loadMore } = shortLinksRepository.views.useLinks(subject)
  const { mutateAsync: createLink } = shortLinksRepository.useCreateLink(invoiceId)
  const [access, setAccess] = useState<Access>("organization")
  const [busy, setBusy] = useState(false)
  const member = useTeamMember()

  async function create() {
    setBusy(true)
    try {
      const { link } = await createLink({
        target: subject,
        // Without it, the link only leads to the invoice, which its organization's people can see anyway.
        grantsView: access !== "organization",
        metadata: { canComment: access === "comment" }
      })
      // A new link always has an address, since it's made where a host opens it.
      if (link.shortUrl !== null) {
        await copy(link.shortUrl)
      }
    } catch (caught) {
      toast.add({ title: "The link couldn’t be created", description: messageOf(caught) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" className="share-button" />}>
        <Share2Icon />
        <span>Share</span>
      </DialogTrigger>
      <DialogContent className="share-dialog">
        <DialogHeader>
          <DialogTitle>Share {number}</DialogTitle>
          <DialogDescription>Short links open this invoice. Turn one off or delete it at any time.</DialogDescription>
        </DialogHeader>
        <div className="share-create">
          <div className="share-access">
            <AccessSwitch
              label="Anyone with the link can view"
              description="Otherwise, only people in your organization can."
              checked={access !== "organization"}
              onChange={(checked) => setAccess(checked ? "view" : "organization")}
            />
            <AccessSwitch
              label="Anyone with the link can comment"
              description="People don’t need an account, but they can add their name."
              checked={access === "comment"}
              onChange={(checked) => setAccess(checked ? "comment" : "view")}
            />
          </div>
          <Button aria-disabled={busy} onClick={() => !busy && void create()}>
            Create link
          </Button>
        </div>
        <section aria-label="Links to this invoice">
          {state === "error" && <p className="form-error">Links couldn’t load. {error?.message}</p>}
          {state === "ready" && links.length === 0 && (
            <p className="muted">
              {member?.isOwner ? "No links to this invoice yet." : "You haven’t made a link to this invoice yet."}
            </p>
          )}
          <ItemGroup className="share-links">
            {links.map((link) => (
              <LinkRow key={link.id} link={link} />
            ))}
          </ItemGroup>
          {cursor && (
            <Button variant="ghost" onClick={() => void loadMore()}>
              Show more links
            </Button>
          )}
        </section>
        <LinkActivity links={links} />
      </DialogContent>
    </Dialog>
  )
}

interface AccessSwitchProps {
  label: string
  description: string
  checked: boolean
  onChange(checked: boolean): void
}

/** One thing a new link can let people do. */
function AccessSwitch({ label, description, checked, onChange }: AccessSwitchProps) {
  // The switch is a span, which a label's `for` can't name, so it points at its label and description.
  const id = useId()
  return (
    <Field orientation="horizontal">
      <Switch
        checked={checked}
        onCheckedChange={onChange}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-description`}
      />
      <FieldContent>
        <FieldLabel id={`${id}-label`} onClick={() => onChange(!checked)}>
          {label}
        </FieldLabel>
        <FieldDescription id={`${id}-description`}>{description}</FieldDescription>
      </FieldContent>
    </Field>
  )
}

/**
 * What a link is called: its address, or its code while it has none. A link that was made for an organization's own domain
 * has none while no domain of the organization is ready.
 */
function nameOf(link: ShortLink) {
  return link.shortUrl === null ? `Link ${link.code}` : shownAddress(link.shortUrl)
}

/** Copies a link's address and says so. */
async function copy(address: string) {
  try {
    await navigator.clipboard.writeText(address)
    toast.add({ title: "Link copied", description: shownAddress(address), timeout: 3000 })
  } catch {
    toast.add({ title: "The link couldn’t be copied", description: address })
  }
}

/** Who a link lets in, or that it's off or has no domain to open on, and how often it was opened. */
function describe(link: ShortLink) {
  let access = "Only your organization can view"
  if (link.shortUrl === null) {
    access = "Doesn’t open until your organization has a domain that’s ready"
  } else if (!link.enabled) {
    access = "Off, so it doesn’t open"
  } else if (link.grantsView) {
    access = `Anyone with the link can ${link.metadata?.canComment === true ? "view and comment" : "view"}`
  }
  const opened =
    link.clicks === 0
      ? "Not opened yet"
      : `Opened ${plural(link.clicks, "time", "times")}, last ${formatTime(link.lastClickedAt ?? link.createdAt)}`
  return `${access}. ${opened}.`
}

/** One link: its address, who it lets in, how often it was opened, and what can be done to it. */
function LinkRow({ link }: { link: ShortLink }) {
  const { mutateAsync: update } = shortLinksRepository.useUpdateLink(link.id)
  const { mutateAsync: removeLink } = shortLinksRepository.useRemoveLink(link.id)
  const address = link.shortUrl

  async function setEnabled(enabled: boolean) {
    try {
      await update({ linkId: link.id, enabled })
    } catch (caught) {
      toast.add({ title: "The link couldn’t be changed", description: messageOf(caught) })
    }
  }

  async function remove() {
    const confirmed = await modals.confirm({
      title: "Delete this link?",
      description: `${nameOf(link)} will stop working for everyone who has it.`,
      confirmLabel: "Delete link"
    })
    if (!confirmed) {
      return
    }
    try {
      await removeLink({ linkId: link.id })
    } catch (caught) {
      toast.add({ title: "The link couldn’t be deleted", description: messageOf(caught) })
    }
  }

  return (
    <Item render={<li />} variant="outline" size="sm" className={link.enabled ? undefined : "link-off"}>
      <ItemContent>
        <ItemTitle className="link-address">{nameOf(link)}</ItemTitle>
        <ItemDescription>{describe(link)}</ItemDescription>
      </ItemContent>
      <ItemActions>
        {address !== null && (
          <Tooltip>
            <TooltipTrigger
              render={<Button variant="ghost" size="icon" aria-label={`Copy ${shownAddress(address)}`} />}
              onClick={() => void copy(address)}
            >
              <CopyIcon />
            </TooltipTrigger>
            <TooltipContent>Copy link</TooltipContent>
          </Tooltip>
        )}
        <Field orientation="horizontal" className="link-toggle">
          <Switch
            checked={link.enabled}
            onCheckedChange={(enabled) => void setEnabled(enabled)}
            aria-label={link.shortUrl === null ? nameOf(link) : `Link ${nameOf(link)}`}
          />
          {/* The switch announces its own state, so the words that show it are for sighted people only. */}
          <FieldLabel aria-hidden="true" onClick={() => void setEnabled(!link.enabled)}>
            {link.enabled ? "On" : "Off"}
          </FieldLabel>
        </Field>
        <Tooltip>
          <TooltipTrigger
            render={<Button variant="ghost" size="icon" aria-label={`Delete ${nameOf(link)}`} />}
            onClick={() => void remove()}
          >
            <Trash2Icon />
          </TooltipTrigger>
          <TooltipContent>Delete link</TooltipContent>
        </Tooltip>
      </ItemActions>
    </Item>
  )
}
