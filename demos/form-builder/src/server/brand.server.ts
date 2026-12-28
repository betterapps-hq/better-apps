import { brand, organization } from "@schema"
import { db, eq } from "void/db"
import { defaultColor } from "../brand/color"
import { filesOf } from "./files.server"
import { brandType } from "./recordTypes"

/** Whose forms they are, and what they look like. */
export interface Brand {
  orgId: string
  name: string
  color: string
  logoFileId: string | null
  logoUrl: string | null
  /** What its file is called. */
  logoName: string | null
  /** The colors found in the logo, most of it first. */
  logoColors: string[]
  contactEmail: string | null
  privacyUrl: string | null
}

export async function readBrand(orgId: string): Promise<Brand> {
  const [[owner], [saved], files] = await Promise.all([
    db.select({ name: organization.name }).from(organization).where(eq(organization.id, orgId)),
    db.select().from(brand).where(eq(brand.orgId, orgId)),
    filesOf(brandType, [orgId])
  ])
  const logo = files.get(orgId)?.find(({ id }) => id === saved?.logoFileId)
  return {
    orgId,
    name: owner?.name ?? "",
    color: saved?.color ?? defaultColor,
    logoFileId: logo?.id ?? null,
    logoUrl: logo?.url ?? null,
    logoName: logo?.name ?? null,
    logoColors: saved?.logoColors ?? [],
    contactEmail: saved?.contactEmail ?? null,
    privacyUrl: saved?.privacyUrl ?? null
  }
}

type BrandChange = Partial<Omit<typeof brand.$inferInsert, "orgId">>

export async function saveBrand(orgId: string, change: BrandChange): Promise<void> {
  await db
    .insert(brand)
    .values({ orgId, color: defaultColor, logoColors: [], ...change })
    .onConflictDoUpdate({ target: brand.orgId, set: change })
}
