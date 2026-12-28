import { currentBrowser, requestHeaders } from "../browser"

/** The request a page's server function would get. */
export const getRequest = (): Request => new Request(currentBrowser().origin, { headers: requestHeaders() })

export const getCookie = (name: string): string | undefined => currentBrowser().cookies.get(name)

export const setResponseStatus = (status: number): void => void (currentBrowser().status = status)
