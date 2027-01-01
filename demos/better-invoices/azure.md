# Deploy Better Invoices on Azure

Use the Azure [deployment prerequisites](../../packages/adapters/provider-azure/README.md#deploy) and build the
workspace packages first. Run these commands from the repository root. Set `AZURE_SUBSCRIPTION_ID` to the signed-in
subscription. The config uses Australia East. The project, environment and region determine the resource names. Check
the group name before deploying. Azure charges for the services in the plan.

```sh
node packages/tooling/cli/bin.js deploy --config demos/better-invoices/azure.config.ts --env sandbox --plan --live
```

## Prepare a new database

For a **new** deployment, create the migration directory and generate the feature tables. The second migration adds the
invoice and Better Auth tables. The third creates the sample organizations, users and invoices. It writes a random
password to a private file outside the checkout. Only password hashes go in the SQL. Store the password securely.

```powershell
$folder = ".generated/azure/migrations"
New-Item -ItemType Directory -Path $folder
node packages/tooling/cli/bin.js generate --config demos/better-invoices/azure.config.ts -o "$folder/001_features.sql"
Copy-Item demos/better-invoices/azure.sql "$folder/002_invoices.sql"
node demos/better-invoices/seed-azure.ts "$folder/003_sample.sql" "$HOME/better-invoices-sandbox.txt"
```

Review the SQL and keep a private copy of the complete directory for later releases. The migration job checks the name
and checksum of each applied file. For an existing deployment, keep its original files and append only missing schema
changes in new numbered migrations. Generate the sample migration just once.

## Deploy and check a release

```sh
node packages/tooling/cli/bin.js deploy --config demos/better-invoices/azure.config.ts --env sandbox --migrations .generated/azure/migrations
```

Open the Container App origin from the health check, leaving off `/healthz`. Sign in as `ada@example.com` with the
generated password. The same private password works for `grace@example.com` and `alan@example.com`. Public sign-up and
the local demo shortcuts are disabled. Use sample data only.

Open an invoice and add a comment and a file. Run the same deploy command again, refresh the invoice and check that the
session, comment and file survived. The live plan should show the same resource names marked for reuse.

## How the app runs

The Azure build packages the TanStack Start server and client assets. Better Auth reads its signing secret from Key
Vault through the app's managed identity. The app and its features share PostgreSQL. Blob Storage holds uploaded files.
Container Apps jobs deliver events and clean up unfinished uploads. Short links use the app origin by default. Front
Door handles custom domains when configured. Deployment leaves public DNS alone.
