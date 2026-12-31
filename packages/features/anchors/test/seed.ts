import type { SeedContext } from "../../../tooling/adapter-test/test/seed-context.js"
import type { ElementAnchor } from "../src/index.js"

export function seedAnchor(random: SeedContext) {
  const value = {
    selector: `:scope > p:nth-of-type(${1 + random.popularity(80)})`,
    offset: { x: random.popularity(100) / 100, y: random.popularity(100) / 100 },
    viewport: { width: 1440, height: 900 }
  } satisfies ElementAnchor
  return { kind: "element" as const, value }
}
