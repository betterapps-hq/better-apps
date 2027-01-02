CREATE TABLE "user" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "email" text NOT NULL,
  "email_verified" boolean DEFAULT false NOT NULL,
  "image" text,
  "is_anonymous" boolean DEFAULT false,
  "created_at" timestamptz NOT NULL,
  "updated_at" timestamptz NOT NULL
);

CREATE UNIQUE INDEX "user_email_unique" ON "user" ("email");

CREATE TABLE "account" (
  "id" text PRIMARY KEY NOT NULL,
  "account_id" text NOT NULL,
  "provider_id" text NOT NULL,
  "user_id" text NOT NULL,
  "access_token" text,
  "refresh_token" text,
  "id_token" text,
  "access_token_expires_at" timestamptz,
  "refresh_token_expires_at" timestamptz,
  "scope" text,
  "password" text,
  "created_at" timestamptz NOT NULL,
  "updated_at" timestamptz NOT NULL,
  FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade
);

CREATE INDEX "account_user_id_idx" ON "account" ("user_id");

CREATE TABLE "verification" (
  "id" text PRIMARY KEY NOT NULL,
  "identifier" text NOT NULL,
  "value" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL,
  "updated_at" timestamptz NOT NULL
);

CREATE INDEX "verification_identifier_idx" ON "verification" ("identifier");

CREATE TABLE "organization" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "slug" text NOT NULL,
  "logo" text,
  "metadata" text,
  "created_at" timestamptz NOT NULL
);

CREATE UNIQUE INDEX "organization_slug_unique" ON "organization" ("slug");

CREATE TABLE "member" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "user_id" text NOT NULL,
  "role" text NOT NULL,
  "created_at" timestamptz NOT NULL,
  FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX "member_organization_user_idx" ON "member" ("organization_id","user_id");

CREATE INDEX "member_user_id_idx" ON "member" ("user_id");

CREATE TABLE "session" (
  "id" text PRIMARY KEY NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "token" text NOT NULL,
  "created_at" timestamptz NOT NULL,
  "updated_at" timestamptz NOT NULL,
  "ip_address" text,
  "user_agent" text,
  "user_id" text NOT NULL,
  "active_organization_id" text,
  FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX "session_token_unique" ON "session" ("token");

CREATE INDEX "session_user_id_idx" ON "session" ("user_id");

CREATE TABLE "invitation" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "email" text NOT NULL,
  "role" text,
  "status" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL,
  "inviter_id" text NOT NULL,
  FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("inviter_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade
);

CREATE INDEX "invitation_organization_idx" ON "invitation" ("organization_id");

CREATE TABLE "page" (
  "document" bytea,
  "id" text PRIMARY KEY NOT NULL,
  "org_id" text NOT NULL,
  "title" text NOT NULL,
  "words" text NOT NULL,
  "created_at" timestamptz NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text,
  FOREIGN KEY ("org_id") REFERENCES "organization"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("changed_by") REFERENCES "user"("id") ON UPDATE no action ON DELETE set null
);

CREATE INDEX "page_org_changed_idx" ON "page" ("org_id","changed_at");

CREATE TABLE "mentions_seen" (
  "user_id" text NOT NULL,
  "org_id" text NOT NULL,
  "seen_at" timestamptz NOT NULL,
  PRIMARY KEY("user_id", "org_id"),
  FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("org_id") REFERENCES "organization"("id") ON UPDATE no action ON DELETE cascade
);

CREATE TABLE "demo_seed" (
  "id" text PRIMARY KEY NOT NULL,
  "started_at" timestamptz NOT NULL,
  "finished_at" timestamptz
);
