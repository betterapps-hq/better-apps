import { currentVisitor } from "../../test/visitor"

/** The request that's being served. All of them come from the browser of whoever is looking. */
export const getRequest = () => currentVisitor().request("/")
