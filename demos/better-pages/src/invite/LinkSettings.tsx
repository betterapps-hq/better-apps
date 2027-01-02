import type { ShortLink, ShortLinksClient } from "@better-apps/short-links/client"
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch
} from "@buildkitgg/shadcn"
import { ChevronDownIcon, CopyIcon, LinkIcon } from "lucide-react"
import { useId } from "react"
import type { LinkSubjectType } from "../appTypes"
import { hosted } from "../hosting"
import { copyText } from "../lib/copyText"
import { useAction } from "../lib/useAction"
import type { Invitation } from "../server/features"
import { invitedRoles, roleNames, type InvitedRole } from "../spaces/roles"
import { renewLink } from "../spaces/spaces.functions"
import { alerts, modals } from "../ui"
import { EmailInvite } from "./EmailInvite"
import { daysFromNow, expiryLabel, linkDays } from "./linkExpiry"
import { shownAddress } from "./shownAddress"
import { useReloadLinks } from "./useReloadLinks"

interface LinkSettingsProps {
  link: ShortLink
  client: ShortLinksClient<LinkSubjectType>
  /** Shows the link for another role. */
  onPick(role: InvitedRole): void
}

type LinkChanges = Omit<Parameters<LinkSettingsProps["client"]["update"]>[0], "linkId">

const roleItems = invitedRoles.map((value) => ({ value, label: roleNames[value] }))

/** The link for one role: ways to send it, whether it takes guests, until when it works, and a new one in its place. */
export function LinkSettings({ link, client, onPick }: LinkSettingsProps) {
  const switchId = useId()
  const { run, isBusy } = useAction()
  const reloadLinks = useReloadLinks()
  const { role, guests } = link.metadata as Invitation
  const address = link.shortUrl ?? ""

  async function change(changes: LinkChanges) {
    alerts.dismiss("change")
    try {
      await client.update({ linkId: link.id, ...changes })
    } catch (error) {
      console.error(error)
      alerts.error({ id: "change", title: "The link didn’t change. Check your connection and try again." })
    }
  }

  async function reset() {
    const isSure = await modals.confirm({
      title: "Reset this link?",
      description:
        "The old link stops working, so send the new one to anyone who hasn’t joined yet. People in this space stay.",
      confirmLabel: "Reset link"
    })
    if (isSure && (await run(async () => renewLink({ data: { role } }), { done: "Link reset" }))) {
      await reloadLinks()
    }
  }

  return (
    <section className="link-settings" aria-label="Link">
      <div className="link-access">
        <LinkIcon />
        <span className="two-lines">
          <strong>Anyone with this link</strong>
          <span>Opens every page in this space</span>
        </span>
        <Select items={roleItems} value={role} onValueChange={(picked) => picked && onPick(picked)}>
          <SelectTrigger aria-label="What people with this link can do">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end" alignItemWithTrigger={false}>
            {roleItems.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="link-address">
        {/* The whole address is copied. */}
        <span>{shownAddress(address)}</span>
        <Button onClick={() => void copyText(address, "Link")}>
          <CopyIcon />
          Copy link
        </Button>
      </div>
      {!hosted && <EmailInvite role={role} />}
      <div className="link-option">
        <label htmlFor={switchId}>People can join without an account</label>
        <Switch
          id={switchId}
          checked={guests}
          onCheckedChange={(checked) => void change({ metadata: { role, guests: checked } })}
        />
      </div>
      <div className="link-option">
        <span>Link expires</span>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                className="plain-choice"
                aria-label={`Link expires: ${expiryLabel(link.expiresAt)}`}
              />
            }
          >
            {expiryLabel(link.expiresAt)}
            <ChevronDownIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {linkDays.map((days) => (
              <DropdownMenuItem key={days} onClick={() => void change({ expiresAt: daysFromNow(days) })}>
                In {days === 1 ? "1 day" : `${days} days`}
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem onClick={() => void change({ expiresAt: null })}>Never</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="link-option">
        <span>Sent to the wrong person?</span>
        <button type="button" className="plain-choice" disabled={isBusy} onClick={() => void reset()}>
          Reset link
        </button>
      </div>
    </section>
  )
}
