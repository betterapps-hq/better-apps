import { currentVisit, type Visit } from "../visit"

/** Something of the open page's studio, read each time it's used, since each test and story has a studio of its own. */
export const ofStudio = <Part extends object>(read: (studio: Visit["studio"]) => Part): Part =>
  new Proxy({} as Part, { get: (_, key) => Reflect.get(read(currentVisit().studio), key) as unknown })
