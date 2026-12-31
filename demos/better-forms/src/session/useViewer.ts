import { useLoaderData } from "@tanstack/react-router"

/** The signed-in person, on the pages for people who make forms. */
export function useViewer() {
  return useLoaderData({ from: "/_app" })
}
