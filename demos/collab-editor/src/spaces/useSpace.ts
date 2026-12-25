import { getRouteApi } from "@tanstack/react-router"

const route = getRouteApi("/_space")

/** The space that's open, with its pages, its people and the viewer. */
export const useSpace = () => route.useLoaderData()
