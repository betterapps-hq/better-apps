import type { App } from "../../src/appTypes"
import { ofStudio } from "./ofStudio"
import { getRequest } from "./startServer"

export const app = ofStudio((studio) => studio.app)
export const identity = ofStudio((studio) => studio.identity)
export const linkHosts = ofStudio((studio) => studio.linkHosts)
export const handlers = {}

type Method = (input?: unknown, options?: object) => Promise<unknown>

/** The features, called as whoever is looking. */
export const api = ofStudio((studio) => {
  const bind = (methods: Record<string, Method>) =>
    Object.fromEntries(
      Object.entries(methods).map(([name, method]): [string, Method] => [
        name,
        (input, options) => method(input, { request: getRequest(), ...options })
      ])
    )
  const features = studio.app.api as unknown as Record<string, Record<string, Method>>
  return Object.fromEntries(Object.entries(features).map(([name, methods]) => [name, bind(methods)]))
}) as unknown as App["api"]
