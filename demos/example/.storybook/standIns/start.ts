import { serverFunctions } from "../../test/serverFunctions"

export const createServerFn = serverFunctions(async (_request, run) => run())

export const getGlobalStartContext = () => undefined
