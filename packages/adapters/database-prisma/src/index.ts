import { mongoAdapter, type MongoDatabase, type MongoOptions } from "./mongo.js"
import { readRelations } from "./relations.js"
export type { MongoDatabase, MongoOptions } from "./mongo.js"
import type { DatabaseAdapterFactory, Row } from "@better-apps/core"
import { sqlAdapter, type SqlConnection, type SqlOptions } from "@better-apps/core/db/sql"
export { transactionWrite } from "@better-apps/core/db/sql"

/** Prisma's raw execution surface, also available on an interactive transaction. */
export interface PrismaTransaction {
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>
  $queryRawUnsafe<T>(query: string, ...values: unknown[]): Promise<T>
}
export interface PrismaDatabase extends PrismaTransaction {
  $transaction<T>(run: (tx: PrismaTransaction) => Promise<T>): Promise<T>
}

/** Use a MongoDB Prisma Client connected to a replica set. */
export function prismaAdapter(prisma: MongoDatabase, options: MongoOptions): DatabaseAdapterFactory
/** SQL clients bind all values as positional parameters. */
export function prismaAdapter(prisma: PrismaDatabase, options?: SqlOptions): DatabaseAdapterFactory
export function prismaAdapter(
  prisma: PrismaDatabase | MongoDatabase,
  options: SqlOptions | MongoOptions = {}
): DatabaseAdapterFactory {
  if (options.provider === "mongodb") {
    return mongoAdapter(prisma, options)
  }
  if (!("$queryRawUnsafe" in prisma)) {
    throw new TypeError("Expected a SQL Prisma Client.")
  }
  function bind(client: object): SqlConnection {
    if (!("$queryRawUnsafe" in client) || typeof client.$queryRawUnsafe !== "function") {
      throw new TypeError("Expected a Prisma transaction.")
    }
    const db = client as PrismaTransaction
    const connection: SqlConnection = {
      client,
      readRelations: (input, schema) =>
        readRelations(
          db,
          input,
          schema,
          !options.provider || options.provider === "pg" || options.provider === "cockroachdb"
        ),
      parameterPrefix: "@P",
      query: (sql, parameters) => db.$queryRawUnsafe<Row[]>(sql, ...parameters),
      execute: (sql, parameters) => db.$executeRawUnsafe(sql, ...parameters),
      transaction: (run) => (client === prisma ? prisma.$transaction((tx) => run(bind(tx))) : run(connection)),
      bind
    }
    // MySQL cannot execute SAVEPOINT through a prepared statement. Prisma manages it on the transaction client.
    if (client !== prisma && "$transaction" in client && typeof client.$transaction === "function") {
      connection.savepoint = (run) => (client as PrismaDatabase).$transaction((tx) => run(bind(tx)))
    }
    return connection
  }
  return sqlAdapter("prisma", bind(prisma), options)
}
