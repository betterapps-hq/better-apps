# Collaboration room server

The Rust server hosts [Collaboration](../../packages/features/collaboration/README.md) over HTTP and WebSocket. Each
active room has one owner. The owner loads the document on demand, orders changes, stores receipts and releases the
document after the last document subscriber leaves. Presence lives in memory.

SQLite uses a single process with an exclusive file lock. PostgreSQL supports a standalone process or a
[cluster](#run-a-cluster). Use direct or session-pooled connections. Budget up to 12 pooled connections plus a dedicated
lock session per replica. Losing the lock session stops the process. Use separate databases for independent deployments.

## Run locally

Use a current stable Rust toolchain with the 2024 edition. From the workspace root in PowerShell, start the server
against a fresh SQLite file in a local data directory. Set `COLLAB_ORIGIN` to the exact web origin of the app.

```powershell
$env:COLLAB_SECRET = node -p "require('node:crypto').randomBytes(32).toString('hex')"
$env:COLLAB_ORIGIN = "http://localhost:5173"
$env:DATABASE_URL = "sqlite://collaboration.sqlite?mode=rwc"
cargo run --locked --release --manifest-path servers/collaboration/Cargo.toml
```

The default `COLLAB_LISTEN` is `127.0.0.1:8091`. Use a persistent volume for the SQLite database and its WAL. For
PostgreSQL, set `DATABASE_URL` to a dedicated database URL. The server creates its tables on first start. Keep the same
secret on the app and server, outside client bundles and logs. The public socket and private HTTP origins can differ.
For remote clients terminate TLS at the proxy. Expose only the room connection upgrade to browsers. Keep administrative
access and the validation stream private. Redact the authorization and WebSocket subprotocol headers.

## Run a cluster

Use one PostgreSQL database and a unique private IP and port for each server. Set `COLLAB_PEER` to the address the
replica can bind and its peers can reach. Keep the cluster in one region on an isolated, encrypted network. The private
TCP protocol authenticates each connection through a one-time PostgreSQL record. It carries grants and document data in
cleartext inside that network. Never expose the peer port to clients or the public internet.

For two local processes, set the same `DATABASE_URL`, `COLLAB_SECRET`, `COLLAB_ORIGIN` and
[scaling policy](../../docs/collaboration/replicas.md) in both terminals. Run these commands in the first terminal and
use ports 8092 and 9102 in the second.

```powershell
$env:COLLAB_LISTEN = "127.0.0.1:8091"
$env:COLLAB_PEER = "127.0.0.1:9101"
cargo run --locked --release --manifest-path servers/collaboration/Cargo.toml
```

Route WebSocket upgrades and trusted HTTP requests to any healthy replica. When validation is enabled, attach a
supervised `roomHost(...).validate(...)` stream directly to **each** replica. The owner rejects work requiring a
validator if its stream is unavailable. Use compatible peer protocols and matching ownership settings across overlapping
releases. Remove a terminating replica from the load balancer before sending SIGTERM. Expect affected clients to
reconnect. After a crash, wait for the ten-second lease to expire before reusing the same peer address.

The [managed runtime](../../docs/collaboration/replicas.md#managed-releases) sets `COLLAB_RELEASE` for each image and
supplies `COLLAB_PEER_LISTEN` and `COLLAB_PEER_DIALER` to route private connections through its TLS transport. A
self-hosted server with only `COLLAB_PEER` uses direct TCP and requires an isolated encrypted network.

## Resources

The app exposes `POST /api/apps/collaboration/subjects/{subjectType}/{subjectId}/tickets`. The JSON request contains a
tab identifier. The response contains a one-use ticket and WebSocket URL. This follows Better Apps' response convention
for credentials without a readable address. See the
[generated OpenAPI document](../../api-reports/better-apps-collaboration.openapi.json).

Use `roomHost` for trusted requests. The room ID is the lowercase SHA-256 hex digest of the UTF-8 JSON array containing
deployment, organization ID or null, subject type and subject ID. The digest identifies the resource. Authentication
requires the bearer secret. Each ticket is valid for at most 60 seconds and binds one actor, tab, generation and
permission set. Admission renews within 15 minutes.

| Method | Path                      | Behavior                                                                                                                                      |
| ------ | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/health`                 | Check the running HTTP process.                                                                                                               |
| GET    | `/scaling`                | Read the configured targets, sampled load and desired number of replicas.                                                                     |
| PUT    | `/rooms/{id}`             | Create the room guard from its key or return the existing guard. First use returns 201 and Location. Repeats return 200.                      |
| GET    | `/rooms/{id}`             | Read the guard and pending fence. A missing or deleted room returns 404.                                                                      |
| POST   | `/rooms/{id}/tickets`     | Create a single-use grant for the connection. Returns 201.                                                                                    |
| PUT    | `/rooms/{id}/fence`       | Suspend admission and writes, invalidate tickets and disconnect current sessions. Returns a strong ETag. Retrying the same operation is safe. |
| GET    | `/rooms/{id}/fence`       | Read the pending operation and its ETag, or 404.                                                                                              |
| DELETE | `/rooms/{id}/fence`       | Resume admission with a fresh access epoch. Requires If-Match.                                                                                |
| DELETE | `/rooms/{id}`             | Permanently tombstone a suspended room and delete its document, writers and receipts. Requires If-Match.                                      |
| GET    | `/rooms/{id}/connections` | Upgrade to a WebSocket using the connection ticket.                                                                                           |
| GET    | `/validation-streams`     | Upgrade to a trusted application WebSocket for document and metadata validation.                                                              |

A missing precondition returns 428. A stale or incorrect ETag returns 412. Both successful deletes return 204. WebSocket
messages carry binary document operations, cursors and room events. Tickets never appear in URLs. Use the app's
access-change workflow to reconcile an unfinished fence before reopening the record.

The server sends a cursor move immediately when the recipient's socket is caught up. When frames are already queued, the
[socket writer](src/room/writer.rs) drains up to 32 at a time. Within that batch it sends the latest compact position
for each moving participant. Full positions, cursor clears and membership events preserve the context for subsequent
moves. Every subscriber remains eligible for cursor updates, including those connected through a gateway. Document
changes and save receipts keep their original order. Applications should use cursor positions for display and store any
path that needs every point as document data.

## Checks

```powershell
cargo test --locked --release --manifest-path servers/collaboration/Cargo.toml
pnpm --filter @better-apps/collaboration build
pnpm --filter @better-apps/collaboration test:coverage
node --test packages/features/collaboration/test/live.mjs
```

The Rust tests default to in-memory SQLite. Repeat with `TEST_DATABASE_URL` pointing at a disposable PostgreSQL
database. They create records and deliberately corrupt selected test rows. The live test needs a running isolated server
with the same `COLLAB_SECRET`. Set `COLLAB_URL` to its HTTP origin if using a different port. The test attaches its own
validator, creates records with random IDs and tombstones them. Run it against each supported store.

To exercise multiple gateways, set `COLLAB_URLS` to comma-separated HTTP origins for every replica. The live test issues
tickets and opens sockets through different replicas, attaches a validator to each, checks revocation and verifies
document recovery. Start the tests once the replicas have discovered each other.

The live suite also interrupts a checkpoint download, drops a save receipt and changes permissions while an edit is
awaiting validation. Seeded traces mix three concurrent writers, rich-text formatting, deletes, list and map changes,
local undo, redo and reconnects. Compare the complete content, marks and surviving relative positions after each round
and again after reopening. To repeat one input sequence, pass `--test-name-pattern="seed 2027"` to `node --test` before
the file name. Client IDs and delivery order can vary between runs.

See [scaling policy and measurements](../../docs/collaboration/replicas.md) for the deployment limits. The app must
supervise validation, coordinate access changes and handle pending edits before closing a client. Cloud provisioning and
editor bindings are separate.
