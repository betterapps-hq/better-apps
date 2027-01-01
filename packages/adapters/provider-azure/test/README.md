# Deploy an Azure sandbox

The [comments app](comments.config.ts) and the [five-feature app](invoices.config.ts) share a project name. The same
environment and provider settings target the same Azure resources. Both apps treat web requests as signed out. A trusted
server caller can supply the test actor `local-user`.

## Prepare the app

Start from a built checkout with Node 26, pnpm 12, PowerShell 7, Azure CLI with Bicep, and Docker for Linux containers.
The Azure account needs permission to create the planned resources, deploy templates, assign scoped roles, push to the
registry and start Container Apps jobs. Register the relevant Azure resource providers in the subscription. Use one
deployment at a time.

From the repository root, choose an example and an environment. Use a new environment for a separate sandbox. The
five-feature example incurs charges for Front Door, Web PubSub and Azure Managed Redis in addition to the shared
services.

```powershell
pnpm build:packages
$config = 'packages/adapters/provider-azure/test/comments.config.ts'
$cli = 'packages/tooling/cli/bin.js'
$env:AZURE_SUBSCRIPTION_ID = az account show --query id -o tsv
node $cli deploy --plan --config $config --env sandbox
node $cli deploy --plan --live --config $config --env sandbox
```

For a new database, generate the initial migration once. Review it before deploying.

```powershell
$sql = '.generated/azure/migrations'
node $cli generate --config $config -o "$sql/001_initial.sql"
node $cli deploy --config $config --env sandbox --migrations $sql
```

Confirm the subscription, resource group and services at the prompt. In automation, `--yes` approves the live plan.
Azure places the app's resources in the planned group. Container Apps also creates a platform-managed infrastructure
group for the environment. Leave that group under Azure's control.

## Check a release

1. Check the reported HTTPS URL at `/healthz`. Verify that the ready revision, migration job and scheduled jobs use the
   published image digest. Inspect the job execution results.
2. From a trusted caller on the private network, create a comment with `app.api.comments.createThread` and save the
   thread and comment IDs. Run the same deploy command again. Check the comment with `app.api.comments.getThread` and
   compare the database ID, secret versions and creation timestamps with the first release.
3. Run `deploy --plan --live` again with the same config and environment. Every managed resource should show `reuse`.

## Enable more features

To expand the comments sandbox, switch to `test/invoices.config.ts`. Generate the complete schema to a file **outside**
the migration directory and compare it with the deployed schema. Put just the new tables, indexes and constraints into
`002_services.sql`. Preserve the applied files and deploy with the same migration directory.

- Upload a test attachment, check full and ranged reads and remove it. Confirm anonymous reads fail and the cleanup job
  succeeds.
- Create a test webhook destination. Verify that its stored secret is encrypted and readable by the app, then remove the
  destination. Keep credentials out of logs.
- Join a room, check that another client sees the member, send a heartbeat and disconnect. Check that the ticket cannot
  be used twice.
- Check the Front Door endpoint's Azure-provided hostname at `/healthz`. This route requires no customer DNS changes.
  Custom certificates require a separate domain validation test.

If a stage fails, inspect the Azure deployment, job and revision logs and refresh the live plan. A partial service or
missing recorded resource can require manual recovery. The CLI does not delete services, revoke roles, remove retired
jobs or roll back SQL. Check ongoing charges after the experiment.
