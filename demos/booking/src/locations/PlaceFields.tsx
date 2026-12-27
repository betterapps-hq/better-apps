import { Field, FieldLabel, InputGroup, InputGroupAddon, InputGroupInput } from "@buildkitgg/shadcn"
import { MapPinIcon } from "lucide-react"
import { useId } from "react"
import { withFieldGroup } from "../forms/useAppForm"
import type { LocationValues } from "./locationForm"

type PlaceValues = Pick<LocationValues, "name" | "address" | "directions">

const empty: PlaceValues = { name: "", address: "", directions: "" }

/** Where a form keeps them. */
export const placeFields = { name: "name", address: "address", directions: "directions" } as const

/** What a building is called and where it is. */
export const PlaceFields = withFieldGroup({
  defaultValues: empty,
  render: function PlaceFields({ group }) {
    const id = useId()
    return (
      <>
        <group.AppField name="name">
          {({ Text }) => <Text label="Name" placeholder="The Annex" required maxLength={60} />}
        </group.AppField>
        <group.Field name="address">
          {({ state: { value }, handleChange }) => (
            <Field>
              <FieldLabel htmlFor={id}>Address</FieldLabel>
              <InputGroup>
                <InputGroupAddon>
                  <MapPinIcon aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  id={id}
                  placeholder="4 Mill Lane, London N1 6BD"
                  autoComplete="off"
                  maxLength={200}
                  value={value}
                  onChange={(event) => handleChange(event.target.value)}
                />
              </InputGroup>
            </Field>
          )}
        </group.Field>
        <group.AppField name="directions">
          {({ Text }) => (
            <Text
              label="How to find it"
              placeholder="Through the teal double doors"
              hint="People see this once they’ve booked"
              maxLength={200}
            />
          )}
        </group.AppField>
      </>
    )
  }
})
