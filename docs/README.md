# Docs

- [Packages and what each is for](../README.md#packages)
- [Sync shared rules and best practices from Playbook](playbook.md)
- [Library bundles, browser entry points and tree shaking](../internal/api-tools/docs/README.md#library-bundles)
- [Define a feature repository, bind typed hooks and share queries](../packages/core/query/README.md)
- [Batching record loads across feature clients](../packages/core/better-apps/README.md#batching-record-loads)
- [Shared client queries, pagination, cache invalidation and pending writes](../packages/core/better-apps/README.md#shared-queries)
- [React hooks for shared queries, pagination and pending writes](../packages/integrations/react/README.md#shared-queries)
- [Write errors in React hooks](../packages/integrations/react/README.md#write-errors), including
  [file changes](../packages/features/attachments/README.md#in-the-browser) and
  [reaction toggles](../packages/features/reactions/README.md#in-the-browser)
- [Database schemas, field selection, joins, guarded counter updates and adapter factory](../packages/core/core/README.md)
- [Database adapter support, atomic increments, JSON filters and bulk inserts](database-adapters.md)
- [Database adapter contract tests, server suites, seed data and benchmarks](../packages/tooling/adapter-test/README.md)
- [Testing features with Vitest, test apps and databases](../packages/tooling/testing/README.md)
- [Generate and check live database schemas for Drizzle, Kysely and Prisma](../packages/tooling/cli/README.md)
- [Plan and deploy an app on AWS](../packages/adapters/provider-aws/README.md)
- [Run Better Invoices on AWS](../demos/better-invoices/aws.md)
- [Plan and deploy a self-hosted Cloudflare Worker](../packages/adapters/provider-cloudflare/README.md)
- [Plan and deploy an app with Azure managed services](../packages/adapters/provider-azure/README.md)
- [Choose a managed engine and adapter or supply an existing database](../packages/adapters/provider-azure/README.md#choose-a-database)
- [Deploy Better Invoices on Azure](../demos/better-invoices/azure.md)
- [Deploy and verify an Azure sandbox](../packages/adapters/provider-azure/test/README.md)
- [Vendored Better Auth source in the CLI](../packages/tooling/cli/docs/vendoring.md)
- [Forked Better Auth source in the Drizzle adapter](../packages/adapters/database-drizzle/docs/fork.md)
- [Database field input transforms](../packages/core/core/README.md#input-transforms)
- [Database adapter audit against Better Auth](adapter-fork-audit.md)
- [Visitors and shared access: users, named people and guests, and what's shared with them](../packages/core/better-apps/docs/visitors.md)
- [The app's own events: sending them with the app's writes, and listening](../packages/core/better-apps/docs/app-events.md)
- [Telemetry: seeing calls, queries and events in the app's own monitoring](../packages/core/better-apps/docs/telemetry.md)
- [Short links spec, with links and their own codes on organizations' domains](../packages/features/short-links/docs/spec.md)
- [Public API reports, and an OpenAPI spec of each feature's calls](../api-reports/README.md)
- [Architecture spec: what's being built for timers, retries, removals, table names, paging and tests before launch](architecture-spec.md)
- [Releases and the npm registry check](releases.md)
- [Deploying on Void](deploy-plan.md)
- [Approval flows: steps, who they ask, votes and where they lead](../packages/features/approval-workflows/docs/flows.md)
- [Approval flows an organization makes](../packages/features/approval-workflows/docs/organization-flows.md)
- [Approval hooks, cached reads and access refusals](../packages/features/approval-workflows/README.md#every-hook)
- [Approval checks: responding for a program, in the app or outside it](../packages/features/approval-workflows/docs/checks.md)
- [Scheduling spec: hours, bookings, group events and rooms](../packages/features/scheduling/docs/spec.md), with its
  [calls](../packages/features/scheduling/docs/api.md),
  [hooks, pagination and cache invalidation](../packages/features/scheduling/docs/hooks.md),
  [options](../packages/features/scheduling/docs/options.md), [tables](../packages/features/scheduling/docs/tables.md)
  and [tests](../packages/features/scheduling/docs/testing.md)
- [Attachments spec: files on records, uploads, downloads and cleanup](../packages/features/attachments/docs/spec.md)
- [Uploading through attachments with UploadCN](../packages/integrations/uploadcn/README.md)
- [Webhooks spec: sending an app's events to other systems and taking in theirs, signed, retried and logged](../packages/features/webhooks/docs/spec.md),
  with its [calls](../packages/features/webhooks/docs/api.md),
  [hooks and cache invalidation](../packages/features/webhooks/docs/hooks.md),
  [options](../packages/features/webhooks/docs/options.md), [tables](../packages/features/webhooks/docs/tables.md),
  [customers' queues](../packages/features/webhooks/docs/queues.md),
  [receiving](../packages/features/webhooks/docs/receiving.md),
  [what a customer's receiver does](../packages/features/webhooks/docs/receivers.md) and
  [the features' events](../packages/features/webhooks/docs/events.md)
- [Domains client and refresh behavior](../packages/features/domains/README.md#in-the-browser)
- [Domains spec, with the one-time Cloudflare for SaaS setup](../packages/features/domains/docs/spec.md)
- [Collaboration package](../packages/features/collaboration/README.md),
  [running the room server](../servers/collaboration/README.md),
  [Better Pages deployment measurements](collaboration/better-pages.md),
  [replica settings and room handoff measurements](collaboration/replicas.md) and
  [single-server measurements](collaboration/single-server.md)
- [Collaboration proposal](collaboration/spec.md), [Collaborative Documents](collaboration/documents.md),
  [document protocol](collaboration/document-protocol.md) and [durable commits](collaboration/document-storage.md),
  [Collaboration implementation and demos](collaboration/implementation.md),
  [editor integration design](collaboration/editor-bindings.md),
  [scalability and capacity testing](collaboration/scaling.md),
  [Velt and Liveblocks comparison](collaboration/coverage.md), [WebSocket benchmarks](collaboration/benchmark.md),
  [room capacity and self-hosting](collaboration/self-hosting.md) and
  [reducing network traffic](collaboration/bandwidth.md)
- [Components spec: ready-made screens for every feature, a design that isn't built](components/spec.md), with
  [how they're built](components/building.md), [comments, files, reactions and presence](components/collaboration.md),
  [approvals](components/approvals.md), [scheduling](components/scheduling.md) and
  [domains, webhooks and short links](components/settings.md)
- [The website: its pages, the Cloud waitlist, how to deploy it and how to add a feature page](../apps/website/README.md)
- [Demo addresses: HTTPS names for the demos, the website and each worktree](demo-addresses.md)
- [Better Pages, a demo where people write pages together](../demos/better-pages/README.md)
- [Deploy Better Pages on AWS or Azure and choose an Azure region](../demos/better-pages/hosted.md)
- [Better Booking spec: meetings and classes, booking pages on organizations' domains, short links and files](../demos/better-booking/docs/spec.md)
- [Better Forms spec: making a form, answering it, sharing it, brands, domains and copies for other apps](../demos/better-forms/docs/spec.md)
