// Drizzle's migrator, which reads the app's migrations from their folder.
const migrations = import.meta.glob<string>("../../drizzle/*.sql", { query: "?raw", import: "default", eager: true })

/** Runs every migration in the order of their numbers, on a database that has none of them. */
export async function migrate(_database: unknown, run: (statements: string[]) => Promise<void>): Promise<void> {
  const inOrder = Object.keys(migrations).toSorted()
  await run(inOrder.flatMap((name) => migrations[name]!.split("--> statement-breakpoint")))
}
