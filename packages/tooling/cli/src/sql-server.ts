import type { DatabaseSchema } from "better-apps"

/** SQL Server rejects a cascade tree that reaches a table twice, even through SET NULL. */
export function sqlServerSchema(input: DatabaseSchema, problems: string[]) {
  const tables = { ...input }
  const ancestors = new Map<string, Set<string>>()
  const visiting = new Set<string>()
  function visit(model: string): Set<string> {
    const known = ancestors.get(model)
    if (known) {
      return known
    }
    const sources = new Set([model])
    visiting.add(model)
    const table = input[model]!
    const paths = Object.entries(table.fields).flatMap(([key, field]) => {
      const ref = field.references
      if (!ref || !input[ref.model] || ref.onDelete === "restrict" || ref.onDelete === "no action") {
        return []
      }
      const roots = visiting.has(ref.model) ? new Set([model]) : visit(ref.model)
      return [{ key, field, ref, roots, cascade: (ref.onDelete ?? "cascade") === "cascade" }]
    })
    // Keep deletes before updates and prefer the longer route over a shortcut to the same ancestor.
    paths.sort((a, b) => Number(b.cascade) - Number(a.cascade) || b.roots.size - a.roots.size)
    for (const { key, field, ref, roots } of paths) {
      if ([...roots].some((root) => sources.has(root))) {
        const fields = {
          ...tables[model]!.fields,
          [key]: { ...field, references: { ...ref, onDelete: "no action" as const } }
        }
        tables[model] = { ...table, fields }
        problems.push(
          `SQL Server uses NO ACTION for "${model}.${key}" to avoid a cycle or multiple cascade paths. Clear remaining references before deleting the parent.`
        )
      } else {
        for (const root of roots) {
          sources.add(root)
        }
      }
    }
    visiting.delete(model)
    ancestors.set(model, sources)
    return sources
  }
  for (const model of Object.keys(input)) {
    visit(model)
  }
  return tables
}
