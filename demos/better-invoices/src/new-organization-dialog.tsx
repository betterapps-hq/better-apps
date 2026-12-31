import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@buildkitgg/shadcn"
import { NewOrganizationForm } from "./new-organization-form"

interface NewOrganizationDialogProps {
  open: boolean
  onOpenChange(open: boolean): void
}

/** Makes another organization, and opens it. */
export function NewOrganizationDialog({ open, onOpenChange }: NewOrganizationDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New organization</DialogTitle>
          <DialogDescription>It has its own invoices, people and domains.</DialogDescription>
        </DialogHeader>
        <NewOrganizationForm>
          {(submit) => (
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
              {submit}
            </DialogFooter>
          )}
        </NewOrganizationForm>
      </DialogContent>
    </Dialog>
  )
}
