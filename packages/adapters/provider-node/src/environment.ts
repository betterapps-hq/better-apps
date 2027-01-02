import { readFileSync } from "node:fs"
export function required(name: string) {
  const value = process.env[name]
  if (!value) {
    throw new Error(`Set ${name} before starting the app.`)
  }
  return value
}

export function connection() {
  const host = required("BETTER_APPS_PG_HOST")
  return {
    host,
    port: Number(process.env.BETTER_APPS_PG_PORT ?? 5432),
    database: "betterapps",
    user: required("BETTER_APPS_PG_USER"),
    password: required("BETTER_APPS_PG_PASSWORD"),
    connectionTimeoutMillis: 10000,
    ssl:
      host === "127.0.0.1"
        ? false
        : {
            rejectUnauthorized: true,
            ca: process.env.BETTER_APPS_PG_CA ? readFileSync(process.env.BETTER_APPS_PG_CA) : undefined
          }
  }
}
