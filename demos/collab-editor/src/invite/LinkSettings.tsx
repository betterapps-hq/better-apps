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
import { copyText } from "../lib/copyText"
import type { Invitation } from "../server/features"
import { invitedRoles, roleNames, type InvitedRole } from "../spaces/roles"
import { alerts } from "../ui"
import { EmailInvite } from "./EmailInvite"
import { daysFromNow, expiryLabel, linkDays } from "./linkExpiry"

interface LinkSettingsProps {
  link: ShortLink
  client: ShortLinksClient<LinkSubjectType>
  /** Shows the link for another role. */
  onPick(role: InvitedRole): void
}

type LinkChanges = Omit<Parameters<LinkSettingsProps["client"]["update"]>[0], "id">

const roleItems = invitedRoles.map((value) => ({ value, label: roleNames[value] }))

/** The link for one role: ways to send it, whether it takes guests, and until when it works. */
export function LinkSettings({ link, client, onPick }: LinkSettingsProps) {
  const switchId = useId()
  const { role, guests } = link.metadata as Invitation
  const address = link.shortUrl ?? ""

  async function change(changes: LinkChanges) {
    alerts.dismiss("change")
    try {
      await client.update({ id: link.id, ...changes })
    } catch (error) {
      console.error(error)
      alerts.error({ id: "change", title: "The link didn’t change. Check your connection and try again." })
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
        {/* Without the protocol, which nobody reads. The whole address is copied. */}
        <span>{address.replace(/^https?:\/\//, "")}</span>
        <Button onClick={() => void copyText(address, "Link")}>
          <CopyIcon />
          Copy link
        </Button>
      </div>
      <EmailInvite role={role} />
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
    </section>
  )
}
