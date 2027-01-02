# Deploy Better Pages

For a Worker with SQLite Durable Objects, follow the [Cloudflare steps](#cloudflare). For PostgreSQL, use the Better
Apps CLI on [AWS or Azure](#aws-or-azure).

## AWS or Azure

Use the [AWS provider](../../packages/adapters/provider-aws/README.md) or
[Azure provider](../../packages/adapters/provider-azure/README.md) prerequisites. Build the workspace packages first.
These deployments use paid services and provider hostnames. No DNS changes are required.

| Service                      | AWS in Ohio               | Azure in Australia East           |
| ---------------------------- | ------------------------- | --------------------------------- |
| Site                         | Fargate behind CloudFront | Azure Container Apps              |
| Page and space rooms         | Axum and Yrs on Fargate   | Axum and Yrs in the app container |
| Pages, accounts and comments | RDS for PostgreSQL        | Azure Database for PostgreSQL     |
| Attachments                  | S3                        | Blob Storage                      |

The app image includes the [room server](../../servers/collaboration/README.md). The app forwards same-origin WebSocket
upgrades to it on loopback. Page edits and presence share the same connection. A separate space room tracks activity
across pages. The managed images join a PostgreSQL fleet even when the service runs one replica. The platform can start
replacements while the previous revision still serves edits. Check the
[rollout requirements](../../docs/collaboration/replicas.md#managed-releases) before changing replica counts, especially
the database connection budget during overlap.

### Plan a deployment

Run these commands from the repository root. Choose `aws` or `azure` and sign in to the corresponding CLI for the live
check. For Azure, set `$env:AZURE_SUBSCRIPTION_ID` to your target subscription. Check the account and resource names
before deploying. The AWS demo uses one day of automated RDS backups.

```powershell
$cloud = "aws"
$config = "demos/better-pages/$cloud.config.ts"
$cli = "packages/tooling/cli/bin.js"
$folder = "$HOME/better-pages-$cloud/migrations"
node $cli deploy --config $config --env sandbox --plan
node $cli deploy --config $config --env sandbox --plan --live
```

For a separate West US instance, set `$env:BETTER_PAGES_AZURE_REGION = "westus"` before running the Azure commands. Use
`--env westus` in both plan and deploy, and use `better-pages-azure-westus` for the migration folder and password file
name. The default Azure region is Australia East. Keep the same region for each environment on subsequent releases.

### Prepare the sample space

Run this once for an empty database. The last command generates a random password shared by the sample accounts in this
deployment. Keep the password file private and save the migrations for future deployments. Use a separate folder for
each environment.

```powershell
New-Item -ItemType Directory -Path $folder
node $cli generate --config $config -o "$folder/001_features.sql"
Copy-Item demos/better-pages/postgres.sql "$folder/002_pages.sql"
node demos/better-pages/seed-hosted.ts "$folder/003_samples.sql" "$HOME/better-pages-$cloud.txt"
Copy-Item servers/collaboration/src/schema.sql "$folder/004_collaboration.sql"
```

For a demo that already has migrations 001 through 003, add only 004. The first time a page opens, Collaboration
initializes it from the sample fixture. There is no import from the earlier text service. Subsequent deployments
preserve committed changes. Removing old provider resources requires a separate review.

Review the SQL, then run the deployment command. To release another version, run the same command with the original
migration files and any new numbered migrations.

```powershell
node $cli deploy --config $config --env sandbox --migrations $folder
```

## Cloudflare

Use a Worker on workers.dev, a D1 database and a private R2 bucket. Each room runs in a SQLite Durable Object in the
same Cloudflare account. PAGE_ROOM handles both page and space rooms. The original PRESENCE_ROOM binding remains for
existing deployments and returns HTTP 410. No external room endpoint is required. Keep the same names, database ID and
secrets on each release. Build the workspace packages first.

For an empty database, apply the SQL migrations in `demos/better-pages/db/migrations` in order. Generate the sample
space once with the `cloudflare` argument so dates and flags use SQLite values. Apply the resulting migration to D1.
Keep the sample password and SQL outside the repository.

```powershell
node demos/better-pages/seed-hosted.ts "$HOME/pages-sample.sql" "$HOME/better-pages-cloudflare.txt" cloudflare
```

Set `VITE_PAGES_URL` to the Worker's HTTPS origin and `DEPLOY_TARGET` to `cloudflare`. From `demos/better-pages`, run
`pnpm exec vp build --mode cloudflare`. This mode uses the seeded accounts and disables public sign-up and email.

Copy `.cloudflare/output/v1` into a private staging directory at the same relative path. In
`workers/default/worker.config.json` under that output, set the Worker name, enable `workersDev` and disable
`previewUrls`. Replace the local bindings under `env` before deploying.

| Binding                                    | Value                                                            |
| ------------------------------------------ | ---------------------------------------------------------------- |
| `DB`                                       | D1 database ID                                                   |
| `STORAGE`                                  | Private R2 bucket name                                           |
| `PRESENCE_ROOM`, `PAGE_ROOM`               | Set each `worker` to the Worker name and keep both class exports |
| `VITE_PAGES_URL`                           | Text binding with the same HTTPS origin used for the build       |
| `BETTER_AUTH_SECRET`, `ATTACHMENTS_SECRET` | Secret bindings with independent random values                   |

Store the two secret values in a private `bindings.json` keyed by binding name. From the staging directory, use the
workspace's `cf` CLI to run `cf deploy --prebuilt --secrets-file bindings.json --dry-run`. Check the target account and
bindings, then repeat without `--dry-run`. For later releases, apply only new migrations and stage a fresh build.

## Test cursors on two devices

Use two different accounts. Two private windows of the same browser can share a login. Use a regular window and a
private window or separate browser profiles. Keep both windows visible. Move the mouse quickly, stop on a word and
select several lines. Verify the other window shows the same words selected. Touch devices can show a remote cursor
without sending a hovering pointer.

Type a temporary sentence and hold Backspace to erase it. Check that the second window follows the text, then reload
after **Saved** and verify the original words remain.

## Try two sessions

Open the site as `ada@example.com`. In a private window, sign in as `grace@example.com` with the same password. Open
**How we get through open day** in both windows. Move the cursor, select words and write in both. Reload the page to
check the merged text. Close one window and watch the other person's avatar leave.

Use sample data only. Public sign-up and outbound email are off. Use **Invite** to copy a role-specific link. Anyone
with a link that allows guests can join with that role. Disable or replace the link when you're finished.
