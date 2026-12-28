import { Button } from "@buildkitgg/shadcn"
import { MailIcon, UserPlusIcon } from "lucide-react"
import { useState } from "react"
import { Sheet } from "../dialogs/Sheet"
import { useDates } from "../lib/useDates"
import { useIsPhone } from "../lib/useIsPhone"
import { useNow } from "../lib/useNow"
import type { Invitation, TeamPerson } from "../server/organization.server"
import { useViewer } from "../session/useViewer"
import { InvitationRow } from "./InvitationRow"
import { InvitationSheet } from "./InvitationSheet"
import { InviteForm } from "./InviteForm"
import { PeopleList } from "./PeopleList"
import { PersonRow } from "./PersonRow"
import { PersonSheet } from "./PersonSheet"
import { asRole } from "./roles"
import { useTeam } from "./useTeam"

interface PeoplePageProps {
  people: readonly TeamPerson[]
  invitations: readonly Invitation[]
}

type Open = { what: "invite" } | { what: "person" | "invitation"; id: string }

/** Everyone in the organization. Whoever runs it invites others, and changes what they can do. */
export function PeoplePage({ people, invitations: everyInvitation }: PeoplePageProps) {
  const viewer = useViewer()
  const dates = useDates()
  const now = useNow()
  const isPhone = useIsPhone()
  const { giveRole, remove, cancel } = useTeam()
  const [open, setOpen] = useState<Open | null>(null)
  const close = () => setOpen(null)

  const { isManager, organization } = viewer
  // A link to join is for whoever runs the organization to hand out.
  const invitations = isManager ? everyInvitation : []
  const canChange = ({ id, role }: TeamPerson) => isManager && role !== "owner" && id !== viewer.id
  const aboutInvitation = ({ createdAt, role }: Invitation) => `Invited ${dates.ago(createdAt, now)} as ${asRole(role)}`
  const openedId = open && "id" in open ? open.id : null
  const person = open?.what === "person" ? people.find(({ id }) => id === openedId) : undefined
  const invitation = open?.what === "invitation" ? invitations.find(({ id }) => id === openedId) : undefined

  return (
    <div className={`sides ${isManager ? "" : "is-one"}`}>
      <main id="main" className="side-work" tabIndex={-1}>
        <div className="page-heading">
          <div className="stack gap-1">
            <h1 className="page-title">
              People<span className="only-computer"> and roles</span>
            </h1>
            <p className="page-about">Everyone here can make forms, share them and read the answers.</p>
          </div>
          {isManager && (
            <Button className="invite-button" onClick={() => setOpen({ what: "invite" })}>
              <UserPlusIcon />
              Invite
            </Button>
          )}
        </div>
        {isPhone ? (
          <PeopleList
            people={people}
            invitations={invitations}
            viewerId={viewer.id}
            canChange={canChange}
            invitedWhen={({ createdAt }) => `Invited ${dates.ago(createdAt, now)}`}
            onOpenPerson={({ id }) => setOpen({ what: "person", id })}
            onOpenInvitation={({ id }) => setOpen({ what: "invitation", id })}
          />
        ) : (
          <ul className="card people">
            {people.map((each) => (
              <PersonRow
                key={each.id}
                person={each}
                isYou={each.id === viewer.id}
                canChange={canChange(each)}
                onRole={(role) => void giveRole(each, role)}
                onRemove={() => void remove(each)}
              />
            ))}
            {invitations.map((each) => (
              <InvitationRow
                key={each.id}
                invitation={each}
                about={aboutInvitation(each)}
                onCancel={() => void cancel(each)}
              />
            ))}
          </ul>
        )}
      </main>
      {isManager && (
        <aside className="side-stage is-only-wide" aria-labelledby="invite-someone">
          <div className="stage-in paper invite">
            <header className="invite-top">
              <MailIcon className="icon" />
              <h2 id="invite-someone">Invite someone</h2>
              <span>Works for 7 days</span>
            </header>
            <div className="invite-body">
              <InviteForm />
            </div>
          </div>
        </aside>
      )}
      {open?.what === "invite" && (
        <Sheet title="Invite someone" about="An invitation works for 7 days." onClose={close}>
          <InviteForm isInDialog />
        </Sheet>
      )}
      {person && (
        <PersonSheet
          person={person}
          onRole={(role) => void giveRole(person, role)}
          onRemove={() => {
            close()
            void remove(person)
          }}
          onClose={close}
        />
      )}
      {invitation && (
        <InvitationSheet
          invitation={invitation}
          about={aboutInvitation(invitation)}
          organizationName={organization.name}
          onCancel={() => {
            close()
            void cancel(invitation)
          }}
          onClose={close}
        />
      )}
    </div>
  )
}
