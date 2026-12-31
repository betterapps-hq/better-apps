import { FormPage } from "../publicForm/FormPage"
import type { FormBrand } from "../server/publicForm.server"
import { useExample } from "./useExample"

/** The top of a form in the brand, where a phone has no room for the whole of it. */
export function ExampleHeader({ brand }: { brand: FormBrand }) {
  const {
    form: { content, coverUrl }
  } = useExample()
  return (
    <div className="example-header" inert aria-hidden="true">
      <FormPage isPreview content={{ ...content, color: null }} coverUrl={coverUrl} brand={brand}>
        {null}
      </FormPage>
    </div>
  )
}
