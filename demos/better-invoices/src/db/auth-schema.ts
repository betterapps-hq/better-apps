import { index, booleanColumn, dateColumn, table, text, uniqueIndex } from "./columns"

// Better Auth's tables for email and password sign-in and for organizations, as its Drizzle adapter reads them. Better
// Auth fills every value, so there are no defaults beyond its own.

export const user = table("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: booleanColumn("email_verified").default(false).notNull(),
  image: text("image"),
  createdAt: dateColumn("created_at").notNull(),
  updatedAt: dateColumn("updated_at").notNull()
})

export const session = table(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: dateColumn("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: dateColumn("created_at").notNull(),
    updatedAt: dateColumn("updated_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    activeOrganizationId: text("active_organization_id")
  },
  (table) => [index("session_user_id_idx").on(table.userId)]
)

export const account = table(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: dateColumn("access_token_expires_at"),
    refreshTokenExpiresAt: dateColumn("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: dateColumn("created_at").notNull(),
    updatedAt: dateColumn("updated_at").notNull()
  },
  (table) => [index("account_user_id_idx").on(table.userId)]
)

export const verification = table(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: dateColumn("expires_at").notNull(),
    createdAt: dateColumn("created_at").notNull(),
    updatedAt: dateColumn("updated_at").notNull()
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)]
)

export const organization = table("organization", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  logo: text("logo"),
  metadata: text("metadata"),
  createdAt: dateColumn("created_at").notNull(),
  /** Its postal address for its invoices, on one or more lines. The app's own addition. */
  address: text("address")
})

export const member = table(
  "member",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    createdAt: dateColumn("created_at").notNull()
  },
  (table) => [
    uniqueIndex("member_organization_user_idx").on(table.organizationId, table.userId),
    index("member_user_id_idx").on(table.userId)
  ]
)

export const invitation = table(
  "invitation",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role"),
    status: text("status").notNull(),
    expiresAt: dateColumn("expires_at").notNull(),
    createdAt: dateColumn("created_at").notNull(),
    inviterId: text("inviter_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" })
  },
  (table) => [index("invitation_organization_idx").on(table.organizationId)]
)
