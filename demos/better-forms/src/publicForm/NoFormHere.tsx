import type { NotFoundRouteProps } from "@tanstack/react-router"
import type { FormBrand } from "../server/publicForm.server"
import { NoForm } from "./NoForm"

/** Shows whose address it is, from what `loadForm` found. */
export function NoFormHere({ data }: NotFoundRouteProps) {
  return <NoForm brand={isBrand(data) ? data : null} />
}

const isBrand = (data: unknown): data is FormBrand =>
  typeof data === "object" && data !== null && "name" in data && "color" in data
