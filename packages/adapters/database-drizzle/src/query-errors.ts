import { hideQueryValues } from "@better-apps/core"
import type { AdapterDriver } from "@better-apps/core/db/adapter"

/**
 * The driver, with the query's values taken out of what it throws. A feature's error can reach a log from anywhere the
 * app calls it, and Drizzle's names every value it tried to save.
 */
export function withoutValuesInErrors(driver: AdapterDriver): AdapterDriver {
  const guard =
    <Input, Result>(run: (input: Input) => Promise<Result>) =>
    async (input: Input): Promise<Result> => {
      try {
        return await run(input)
      } catch (error) {
        hideQueryValues(error)
        throw error
      }
    }
  return {
    create: guard(driver.create),
    createMany: guard(driver.createMany),
    findOne: guard(driver.findOne),
    findMany: guard(driver.findMany),
    count: guard(driver.count),
    countGroups: guard(driver.countGroups),
    update: guard(driver.update),
    updateMany: guard(driver.updateMany),
    incrementOne: guard(driver.incrementOne),
    consumeOne: guard(driver.consumeOne),
    deleteMany: guard(driver.deleteMany),
    batch: guard(driver.batch),
    batchWith: guard(driver.batchWith),
    withTransaction: (tx) => withoutValuesInErrors(driver.withTransaction(tx))
  }
}
