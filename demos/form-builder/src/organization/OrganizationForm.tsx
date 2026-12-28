import { useAttachmentsClient } from "@better-apps/attachments/react"
import { Button, DialogFooter, FieldGroup } from "@buildkitgg/shadcn"
import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { useState } from "react"
import type { App } from "../appTypes"
import { changeBrand } from "../brand/brand.functions"
import { defaultColor } from "../brand/color"
import { findColors } from "../brand/findColors"
import { LogoChoice } from "../brand/LogoChoice"
import { AddressField } from "../components/AddressField"
import { checkGiven } from "../fields/checks"
import { useAppForm } from "../fields/useAppForm"
import { toSlug, whyNotSlug } from "../forms/slug"
import { shownHost } from "../lib/addresses"
import { useAction } from "../lib/useAction"
import { brandType } from "../server/recordTypes"
import { checkFreeAddress, makeOrganization } from "./organization.functions"

interface OrganizationFormProps {
  /** What free addresses end in, such as `btap.app`. */
  freeZone: string
  /** What its button says, and what it says while it works. */
  action: string
  busy: string
  onCancel?: () => void
}

const askedLabel = (typed: string) => typed.trim().toLowerCase()

/** Makes an organization with a free address for its forms, and opens it. Its logo can wait. */
export function OrganizationForm({ freeZone, action, busy, onCancel }: OrganizationFormProps) {
  const attachments = useAttachmentsClient<App>()
  const [logo, setLogo] = useState<File | null>(null)
  const [isOwnLabel, setOwnLabel] = useState(false)
  const { writeError, run } = useAction()

  const form = useAppForm({
    defaultValues: { name: "", label: "" },
    onSubmit: async ({ value }) => {
      const isMade = await run(async () => {
        const orgId = await makeOrganization({ data: { name: value.name, label: askedLabel(value.label) } })
        if (logo) {
          await saveLogo(orgId, logo)
        }
      })
      if (isMade) {
        // A full load, so nothing loaded for another organization stays in the browser.
        window.location.assign("/")
      }
    }
  })

  /** The organization is there already, so a logo that can't be saved only has to be added again in its settings. */
  async function saveLogo(orgId: string, file: File) {
    try {
      const [uploaded, logoColors] = await Promise.all([
        attachments.upload(file, { subjectType: brandType, subjectId: orgId }),
        findColors(file)
      ])
      await changeBrand({ data: { logoFileId: uploaded.id, logoColors, color: logoColors[0] ?? defaultColor } })
    } catch (error) {
      console.warn("The logo wasn’t saved", error)
    }
  }

  return (
    <form.AppForm>
      <form.Form>
        <FieldGroup>
          <InputField
            form={form}
            name="name"
            label="Name"
            autoComplete="organization"
            maxLength={80}
            validators={{ onSubmit: checkGiven("Enter a name.") }}
            listeners={{
              onChange: ({ value }) => {
                if (!isOwnLabel) {
                  form.setFieldValue("label", toSlug(value))
                }
              }
            }}
          />
          <form.Field
            name="label"
            validators={{
              onChangeAsyncDebounceMs: 300,
              onChangeAsync: async ({ value }) => {
                const label = askedLabel(value)
                if (!label || whyNotSlug(label)) {
                  return undefined
                }
                return (await checkFreeAddress({ data: { label } })) ? undefined : "Someone has that one. Try another."
              },
              onSubmit: ({ value }) => whyNotSlug(askedLabel(value))
            }}
          >
            {(field) => {
              const { value, meta } = field.state
              const [error] = meta.errors
              const isFree = meta.isDirty && !meta.isValidating && !error && !whyNotSlug(askedLabel(value))
              return (
                <AddressField
                  label="Free address for its forms"
                  after={`.${shownHost(freeZone)}`}
                  maxLength={60}
                  value={value}
                  isFree={isFree}
                  error={error}
                  hint={
                    isFree
                      ? "It’s free to take. You can use your own domain later."
                      : "You can use your own domain later."
                  }
                  onBlur={field.handleBlur}
                  onChange={(label) => {
                    setOwnLabel(true)
                    field.handleChange(label)
                  }}
                />
              )
            }}
          </form.Field>
          <LogoChoice logo={logo} onPick={setLogo} />
          <form.Refusal error={writeError} />
          {onCancel ? (
            <DialogFooter>
              <Button variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
              <form.Submit busy={busy}>{action}</form.Submit>
            </DialogFooter>
          ) : (
            <form.Submit busy={busy} className="button-wide button-big">
              {action}
            </form.Submit>
          )}
        </FieldGroup>
      </form.Form>
    </form.AppForm>
  )
}
