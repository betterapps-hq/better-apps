import { useRouter } from "@tanstack/react-router"
import { useAction } from "../lib/useAction"
import { useRefusal } from "../lib/useRefusal"
import { firstName } from "../lib/words"
import type { Invitation, TeamPerson } from "../server/organization.server"
import { authClient } from "../session/authClient"
import { useViewer } from "../session/useViewer"
import { modals } from "../ui"
import { asRole, type Role } from "./roles"

/** Changes who's in the organization, and what they can do. */
export function useTeam() {
  const router = useRouter()
  const { organization } = useViewer()
  const { writeError, run } = useAction()
  useRefusal(writeError)

  /** Gives back whether it's done, once the page shows it. */
  async function change(ask: () => Promise<unknown>, done: string) {
    const isDone = await run(ask, done)
    if (isDone) {
      await router.invalidate({ sync: true })
    }
    return isDone
  }

  const giveRole = ({ memberId, name }: TeamPerson, role: Role) =>
    change(
      () => authClient.organization.updateMemberRole({ memberId, role }),
      `${firstName(name)} is ${asRole(role)} now`
    )

  async function remove({ memberId, name }: TeamPerson) {
    const first = firstName(name)
    const isMeant = await modals.confirm({
      title: `Remove ${name}?`,
      description: (
        <span className="stack gap-3">
          <span>
            {first} can’t open {organization.name} anymore.
          </span>
          <span>The forms {first} made stay, with all their answers.</span>
        </span>
      ),
      confirmLabel: `Remove ${first}`,
      cancelLabel: `Keep ${first}`
    })
    return (
      isMeant && change(() => authClient.organization.removeMember({ memberIdOrEmail: memberId }), `${name} is removed`)
    )
  }

  const cancel = ({ id, email }: Invitation) =>
    change(
      () => authClient.organization.cancelInvitation({ invitationId: id }),
      `The invitation for ${email} is canceled`
    )

  return { giveRole, remove, cancel }
}
