import { notFound } from "@tanstack/react-router"
import type { PublicForm } from "../server/publicForm.server"
import { getPublicForm, getSite } from "./publicForm.functions"

/** The form at an address, or a page that says whose address it is. */
export async function loadForm(address: { site: string; slug: string }): Promise<PublicForm> {
  const form = await getPublicForm({ data: address })
  if (!form) {
    throw notFound({ data: await getSite({ data: { site: address.site } }) })
  }
  return form
}
