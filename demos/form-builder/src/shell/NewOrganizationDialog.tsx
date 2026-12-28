import { Sheet } from "../dialogs/Sheet"
import { OrganizationForm } from "../organization/OrganizationForm"
import { useViewer } from "../session/useViewer"

/** Makes another organization, and opens it. */
export function NewOrganizationDialog({ onClose }: { onClose: () => void }) {
  const { freeZone } = useViewer()
  return (
    <Sheet
      title="New organization"
      about="It has its own forms, answers and people. You’ll be its owner."
      onClose={onClose}
    >
      <OrganizationForm freeZone={freeZone} action="Create it" busy="Creating it" onCancel={onClose} />
    </Sheet>
  )
}
