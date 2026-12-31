import { useLoaderData } from "@tanstack/react-router"

/** The signed-in person, on the pages for hosts. */
export function useViewer() {
  return useLoaderData({ from: "/_host" })
}
