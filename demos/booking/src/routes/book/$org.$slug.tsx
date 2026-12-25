import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"
import { BookTime } from "../../booking/BookTime"
import { JoinClass } from "../../booking/JoinClass"
import { getBookable } from "../../scheduling/guest.functions"
import { pageTitle } from "../../site/pageTitle"

export const Route = createFileRoute("/book/$org/$slug")({
  validateSearch: z.object({
    /** How many weeks in a row, once when absent. */
    weeks: z.coerce.number().int().min(2).max(52).optional().catch(undefined),
    /** The time that's picked, such as `2027-01-14T14:00`. */
    time: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
      .optional()
      .catch(undefined),
    /** Whether they're on to their details. */
    details: z.boolean().optional().catch(undefined)
  }),
  loader: ({ params: { org, slug } }) => getBookable({ data: { org, slug } }),
  head: ({ loaderData, matches }) => ({ meta: [pageTitle(loaderData?.title ?? "Book", matches)] }),
  component: BookablePage
})

function BookablePage() {
  const item = Route.useLoaderData()
  const { slug } = Route.useParams()
  return item.kind === "class" ? <JoinClass key={slug} item={item} /> : <BookTime key={slug} item={item} />
}
