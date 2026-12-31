import { isMatch, type AnyRouteMatch } from "@tanstack/react-router"

/** A guest page's title, with the studio's name from the page around it. */
export function pageTitle(title: string, matches: AnyRouteMatch[]): { title: string } {
  const site = matches.find(({ routeId }) => routeId === "/book/$org")
  return { title: site && isMatch(site, "loaderData.name") ? `${title} | ${String(site.loaderData.name)}` : title }
}
