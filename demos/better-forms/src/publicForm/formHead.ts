import { paletteOf } from "../brand/color"
import type { PublicForm } from "../server/publicForm.server"

/** What browsers and chat apps say about a form's page. */
export function formHead(form: PublicForm | undefined) {
  if (!form) {
    return { meta: [{ title: "There’s no form here" }] }
  }
  const { content, brand } = form
  const about = content.description || `A form from ${brand.name}`
  return {
    meta: [
      { title: `${content.name} | ${brand.name}` },
      { name: "description", content: about },
      { property: "og:title", content: content.name },
      { property: "og:description", content: about },
      { property: "og:site_name", content: brand.name },
      { name: "theme-color", content: paletteOf(content.color ?? brand.color).fill }
    ]
  }
}
