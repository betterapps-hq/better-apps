# Deploy Better Invoices on AWS

Use the [AWS provider prerequisites](../../packages/adapters/provider-aws/README.md#deploy) and a separate environment.
The [demo config](aws.config.ts) uses `us-east-2`, one day of RDS backups and the AWS-provided CloudFront hostname.
Check that the region supports all the planned services. Run the commands from the repository root after building the
workspace packages.

```sh
node packages/tooling/cli/bin.js deploy --config demos/better-invoices/aws.config.ts --env sandbox --plan --live
```

## Prepare an empty database

Generate the feature migration and copy the shared PostgreSQL schema. The sample data generator writes a random password
to a new private file outside the checkout. Keep this password and all three migrations. Each deployment checks the
names and checksums of applied migrations.

```powershell
$folder = ".generated/aws/migrations"
New-Item -ItemType Directory -Path $folder
node packages/tooling/cli/bin.js generate --config demos/better-invoices/aws.config.ts -o "$folder/001_features.sql"
Copy-Item demos/better-invoices/azure.sql "$folder/002_invoices.sql"
node demos/better-invoices/seed-azure.ts "$folder/003_sample.sql" "$HOME/better-invoices-aws.txt"
```

## Release the site

Review the SQL and the live plan. The following command creates billable resources.

```sh
node packages/tooling/cli/bin.js deploy --config demos/better-invoices/aws.config.ts --env sandbox --migrations .generated/aws/migrations
```

Open the printed URL and sign in with `ada@example.com` and the generated password. Add a comment to an invoice. Run the
same deployment command with the original migration directory, then reload that invoice to check the comment. Keep DNS
changes separate. A customer hostname needs domain validation and a CNAME before it can serve traffic.
