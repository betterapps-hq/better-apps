# Reducing Collaboration traffic

A room should send a cursor position only when it changes, only to authorized clients that can display it, and only
while they need it. Document updates have a separate delivery guarantee. Keep a complete, recoverable history of
accepted changes through the latest checkpoint and its tail. The [implementation plan](implementation.md) uses one new
protocol. The prototype formats below provide a measurement baseline only.

## Cursor experiment

An isolated Node process ran the compiled [Presence room](../../packages/features/presence/src/room.ts) with 25
synthetic members and two senders. Each sender sent five element cursors per second for five seconds. Messages were
staggered by 100 ms. Every offset used the [element anchor](../../packages/features/anchors/src/dom.ts) precision of one
thousandth of the target bounds. The three repeated selectors represented a short ID, a data attribute and a path. The
separate high-turnover trace used a different data attribute on every move.

The harness serialized client messages, captured actual room JSON, and checked recipients, delivery count and decoded
cursor values. It independently encoded and decoded the same synthetic points with a general dictionary of element
anchors. The table counts application payload bytes across a whole room. Ingress means browser to room. Egress sums all
room-to-browser delivery. Setup, roster, authorization, metadata, document changes, provider envelopes, heartbeats,
network headers, TLS, compression and encryption overhead are excluded. Timing and visibility are synthetic. This is
distinct from the fixed 128-byte [server load test](self-hosting.md).

| Cursor case                                                     | Ingress bytes | Egress bytes | Receiver deliveries |
| --------------------------------------------------------------- | ------------: | -----------: | ------------------: |
| Repeated elements, current JSON                                 |         9,009 |      281,016 |               1,200 |
| Repeated elements, binary                                       |         1,066 |       27,984 |               1,200 |
| Repeated elements, binary, six interested recipients per update |         1,066 |        6,996 |                 300 |
| Different element on every move, current JSON                   |         9,279 |      287,496 |               1,200 |
| Different element on every move, binary                         |         2,700 |       67,200 |               1,200 |

With every recipient present, binary encoding reduced ingress by 88.2% and egress by 90.0% on the first trace. All 50
positions arrived at each intended peer with the original offsets and timestamps. The second trace still saved 70.9% in
and 76.6% out. The six-recipient result assumes a known, stable interest set. It saves another 75% of the binary egress
by deliberately skipping unseen cursors. It excludes the traffic needed to maintain subscriptions.

For 200 rooms using that dictionary and repeating the first trace one hour per day for 30 days, modeled cursor traffic
drops from 38.9 to 4.6 decimal GB in and from 1,214 to 121 GB out. Six interested recipients would take egress to 30 GB.
These are application bytes, separate from total billed traffic. A provider can meter message count, active duration or
fixed units even if payloads shrink.

### Encoding and scheduling

Use one remembered element per sender on each ordered stream. In a second simulation, removing the general dictionary
added just 288 outgoing bytes over 1,200 deliveries with repeated targets. With a new target on every move it saved
2,400 bytes because there was no dictionary slot to send. Every position round-tripped at the original precision. These
measurements compare application payloads for the same 25-person fixture.

| Layout                     | Ingress bytes | Egress bytes | Egress reduction vs JSON |
| -------------------------- | ------------: | -----------: | -----------------------: |
| Full element on every move |         2,390 |       59,760 |                    78.7% |
| Last element only          |         1,078 |       28,272 |                    89.9% |
| General dictionary         |         1,066 |       27,984 |                    90.0% |

The last-element layout used 2,600 bytes in and 64,800 bytes out on the high-turnover trace. Its savings depend on how
often the target changes. The simpler repeated-target result is the design baseline.

1. **Send absolute positions.** In the simulation a move uses one flag byte, a two-byte sequence, two four-byte
   timestamps in hundredths of a millisecond and two two-byte coordinates. The room adds a two-byte sender slot. This is
   15 bytes up and 17 down. A complete position adds six bytes for viewport dimensions and selector length, plus the
   UTF-8 selector. Timestamps round by at most 0.005 ms. Use stream-relative time and reset before wrap. The two-byte
   sender slot is a fixture assumption. Use an unsigned variable-length integer on the wire so that the fixture width
   imposes no attendance policy. Measure the actual identifier lengths in the production codec.
2. **Track what each receiver knows.** Send a complete position on first delivery, target change, resize, rejoin or
   renewed visibility. Keep a bounded set of recent senders per connection. Eviction forces the next position for that
   sender to carry the full target. A clear, denied access or lost stream invalidates the target. Scope sender slots to
   the admitted session. Reject malformed selectors, lengths, positions and unknown references. Carry custom anchor
   kinds as bounded full values in the same protocol.
3. **Coalesce before encoding.** Keep the latest complete logical value for each participant. Compare it with the last
   target successfully enqueued on that ordered connection. If a move to another element is replaced under pressure, the
   next move still carries that element. Never remove an encoded definition from a queue while retaining moves that
   depend on it. On invalid state request a fresh position. Test this with a late joiner, two receivers at different
   speeds and a disconnect during a target change.
4. **Skip work for solo authors.** Suppress unchanged values and stop transmitting cursors when nobody eligible can see
   them. Trigger a complete current position when demand resumes. A hidden viewer cannot trigger a visible demand
   signal. Continue document saves and access checks regardless of audience.
5. **Avoid a fixed wait.** Send immediately on a writable connection. Under pressure replace unsent moves, retain the
   final position or clear, and reduce sender rate. Keep controls and documents independently bounded. Adaptive
   smoothing runs at the receiver.

Viewport subscriptions and peer delivery are deferred. Revisit them only with measured egress or latency pressure after
accounting for subscription traffic, reset handling and reconnects. For a future visibility filter, intersect each
requested audience with authorization before sending data.

The earlier dictionary experiment also simulated an 8 ms collection window with unfragmented
[WebSocket framing](https://www.rfc-editor.org/rfc/rfc6455.html#section-5.2). With staggered arrivals it saved zero
bytes and delayed every position by 8 ms. With arrivals paired 4 ms apart, frames fell from 1,200 to 625. Outgoing bytes
including frame headers fell from 30,384 to 29,855. Average added delay was 6.08 ms. TCP, TLS and managed message
billing can change the economics.

## Document traffic

Run the same Yjs fixtures used in the [self-hosting experiments](self-hosting.md). These byte counts exclude message
envelopes, receipts and any authentication. Each merged or reconstructed document was checked against the reference. The
snapshot compression control used the then-current UTF-8 Collaboration proposal in a Y.Text and Brotli quality 4.

| Operation                                   |            Bytes | Design implication                                                                                               |
| ------------------------------------------- | ---------------: | ---------------------------------------------------------------------------------------------------------------- |
| 120 updates encoded separately as Base64    |            7,248 | Avoid text encoding for document data.                                                                           |
| Same 120 raw binary updates                 |            5,294 | Send binary on the shared connection.                                                                            |
| Compress each small update independently    |            5,631 | Leave small frames uncompressed.                                                                                 |
| Merge groups of six already queued updates  |            4,387 | Merge safe batches for the same actor and scope. Keep individual receipt semantics.                              |
| Merge all 120 updates                       |            4,134 | Suitable for pending replay where authorization and attribution allow it. Never delay a user to fill this batch. |
| Full snapshot after those changes           |           36,386 | Reserve a full snapshot for first load or lost history.                                                          |
| Missing changes for a peer two edits behind |              395 | Use the common generation and a verified revision or [Yjs diff](https://docs.yjs.dev/api/document-updates).      |
| Diff against an equal state vector          |              299 | Deletion information can remain. An equal vector alone cannot certify a durable save or identical contents.      |
| Prose snapshot before and after Brotli      | 31,240 to 11,002 | Test compression for substantial snapshots with bounded decompression.                                           |

[Hosted Better Pages](../../demos/better-pages/src/text/syncLink.ts) checks again 750 ms after an idle reply. Its
[server](../../demos/better-pages/src/hosted/documents.server.ts) constructs a Base64 diff even for a reader already at
the head. In this fixture the 299-byte unchanged diff occupies 400 Base64 bytes. At a theoretical 4,800 polls per hour
with zero response time, that field alone would use 1.92 MB per idle tab. Real values depend on document history and
round-trip time.

Use push for live changes. Include the committed revision and generation on a lightweight heartbeat. Skip document bytes
only when the confirmed head matches and no changes are pending. On a gap fetch missing updates, then fall back to a
bounded snapshot when necessary. Keep save receipts and retry IDs intact when combining frames. Compress a size-bounded
standalone snapshot when it helps. Exclude credentials and unrelated principals from its compression context. Cap
expansion before allocating memory.

## Production checks

Track bytes and messages in each direction separately for joins, presence, edits, receipts, heartbeats, snapshots and
retries. Compare per-recipient bytes with provider billing and CPU time. Measure input-to-render p95, dropped stale
positions, visible final positions and commit latency under sparse and dense traffic. Test slow receivers, large pastes,
denial and revocation, stale targets, rollover and resumed visibility. Require every permitted edit to converge and
every acknowledged edit to survive restart. Keep payloads, selection content and identifiers out of telemetry.
