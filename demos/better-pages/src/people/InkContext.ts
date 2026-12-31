import { createContext } from "react"
import type { Ink } from "./inks"

/** Which color each person writes in, by their user id. */
export const InkContext = createContext<ReadonlyMap<string, Ink>>(new Map())
