import { useLoaderData } from "@tanstack/react-router"

/** The apps that miss copies of the open form, or that are off. It's empty for whoever doesn't manage them. */
export const useTroubles = () => useLoaderData({ from: "/_app/forms/$formId" }).troubles
