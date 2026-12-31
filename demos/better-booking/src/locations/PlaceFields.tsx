import { InputField, type FormWithValues } from "@buildkitgg/shadcn-tanstack-form"
import { MapPinIcon } from "lucide-react"
import { checkGiven } from "../forms/checks"
import type { PlaceFormValues } from "./locationForm"

interface PlaceFieldsProps {
  form: FormWithValues<Omit<PlaceFormValues, "photo">>
}

/** What a building is called and where it is. */
export function PlaceFields({ form }: PlaceFieldsProps) {
  return (
    <>
      <InputField
        form={form}
        name="name"
        label="Name"
        placeholder="The Annex"
        required
        validators={{ onSubmit: checkGiven("Enter a name.") }}
        maxLength={60}
      />
      <div className="place-address">
        <InputField
          form={form}
          name="address"
          label="Address"
          placeholder="4 Mill Lane, London N1 6BD"
          autoComplete="off"
          maxLength={200}
        />
        <MapPinIcon aria-hidden="true" />
      </div>
      <InputField
        form={form}
        name="directions"
        label="How to find it"
        placeholder="Through the teal double doors"
        hint="People see this once they’ve booked"
        maxLength={200}
      />
    </>
  )
}
