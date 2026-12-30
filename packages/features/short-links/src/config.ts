// Short links' settings: what `shortLinks()` was given, checked once and with its defaults.
import { isOrgAdmin } from "better-apps"
import { z } from "zod"
import { eventSettings, type EventSettings } from "./activity.js"
import { codeLimits } from "./codes.js"
import { isUnder, type CookieSettings } from "./cookie.js"
import { ShortLinksError } from "./errors.js"
import type { LinkHosts, LinkRules, LinkSource, ShortLinksOptions } from "./options.js"

/** Short links' settings, checked once when the feature is created. */
export interface Config {
  subjects: Readonly<Record<string, LinkRules>>
  validateUrl: ShortLinksOptions["validateUrl"]
  canManage: NonNullable<ShortLinksOptions["canManage"]>
  path: string
  baseUrl: string | undefined
  /** `hosts`, with `baseUrl`, which it needs. */
  hosts: (LinkHosts & { baseUrl: string }) | undefined
  codeLength: number
  cookie: CookieSettings
  notFound: NonNullable<ShortLinksOptions["notFound"]>
  events: EventSettings
  source: LinkSource | undefined
}

/** An http or https URL, with any host, including `127.0.0.1` and `[::1]`. */
// `abort` stops at a value that isn't a URL, so later checks can parse it.
export const httpUrl = z.url({ protocol: /^https?$/, abort: true })

/** `baseUrl`: an http or https URL that short URLs can follow with a path, so without credentials, query or fragment. */
const baseUrlSchema = httpUrl.refine((value) => {
  const url = new URL(value)
  // A parsed URL escapes `?` and `#` in its path, so either one in `href` starts a query or a fragment.
  return url.username === "" && url.password === "" && !/[?#]/.test(url.href)
})

const notFoundPage = () =>
  new Response("This link isn't available. It may have been turned off, expired or mistyped.\n", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "private, no-store" }
  })

/** The settings for some options, or the setup error that says what's wrong with them. */
export function resolve(options: ShortLinksOptions): Config {
  const path = options.path ?? "/s"
  if (!/^(\/[\w\-.~]+)+$/.test(path)) {
    throw new Error(`Short links' path "${path}" must start with / and have no empty segments or trailing /.`)
  }
  const codeLength = options.codeLength ?? codeLimits.defaultLength
  if (!Number.isInteger(codeLength) || codeLength < codeLimits.minGenerated || codeLength > codeLimits.maxGenerated) {
    throw new Error(
      `\`codeLength\` must be a whole number from ${codeLimits.minGenerated} to ${codeLimits.maxGenerated}.`
    )
  }
  let baseUrl: string | undefined
  if (options.baseUrl !== undefined) {
    const parsed = baseUrlSchema.safeParse(options.baseUrl)
    if (!parsed.success) {
      throw new Error(
        `\`baseUrl\` must be an http or https URL without credentials, a query or a fragment, such as https://go.example.com.`
      )
    }
    baseUrl = new URL(parsed.data).href.replace(/\/+$/, "")
  }
  let hosts: Config["hosts"]
  if (options.hosts !== undefined) {
    if (typeof options.hosts.resolve !== "function") {
      throw new Error("`hosts.resolve` must be a function that says whose links a host opens.")
    }
    // An action can be called from an organization's domain, which doesn't open everyone's links.
    if (baseUrl === undefined) {
      throw new Error(
        "Short links with `hosts` need `baseUrl`, the app's own origin, where links with the app's codes open."
      )
    }
    hosts = { ...options.hosts, baseUrl }
  }
  const cookieName = options.cookie?.name ?? "better-apps-links"
  if (!/^[\w\-.]+$/.test(cookieName)) {
    throw new Error(`The cookie name "${cookieName}" may use only letters, digits, _, - and .`)
  }
  const cookieMaxAge = options.cookie?.maxAge ?? 30 * 24 * 60 * 60
  if (!Number.isInteger(cookieMaxAge) || cookieMaxAge <= 0) {
    throw new Error("The cookie's `maxAge` must be a whole number of seconds above 0.")
  }
  const domain = options.cookie?.domain
  if (domain !== undefined) {
    if (!/^\.?([a-z\d-]+\.)*[a-z\d-]+$/i.test(domain)) {
      throw new Error(`The cookie's domain "${domain}" must be a host name, such as example.com.`)
    }
    if (baseUrl !== undefined && !isUnder(new URL(baseUrl).hostname, domain)) {
      throw new Error(`\`baseUrl\`'s host must be under the cookie's domain, "${domain}", or browsers drop the cookie.`)
    }
  }
  const source = options.source
  if (source !== undefined && !/^[\w\-.]{1,64}$/.test(source.param)) {
    throw new Error(`The source parameter "${source.param}" must be 1 to 64 letters, digits, _, - and .`)
  }
  return {
    subjects: options.subjects ?? {},
    validateUrl: options.validateUrl,
    canManage: options.canManage ?? (({ actor }) => isOrgAdmin(actor)),
    path,
    baseUrl,
    hosts,
    codeLength,
    cookie: { name: cookieName, maxAge: cookieMaxAge, domain },
    notFound: options.notFound ?? notFoundPage,
    events: eventSettings(options.events),
    source
  }
}

/** How links work on a subject type, or `undefined` for one the feature doesn't have. */
export function rulesFor(config: Config, subjectType: string | null): LinkRules | undefined {
  return subjectType !== null && Object.hasOwn(config.subjects, subjectType) ? config.subjects[subjectType] : undefined
}

/** How links work on a subject type, or the error that says links can't point to it. */
export function rulesOf(config: Config, subjectType: string): LinkRules {
  const rules = rulesFor(config, subjectType)
  if (!rules) {
    throw new ShortLinksError("INVALID_INPUT", `Links can't point to "${subjectType}" records.`)
  }
  return rules
}
