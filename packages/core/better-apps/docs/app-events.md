# The app's own events

An app's own code, such as its invoices, can send events and listen to them without being a feature. Declare the events
in `createBetterApps`, send one with `app.emit`, and listen with `on`:

```ts
export const app = createBetterApps({
  database: drizzleAdapter(db, { provider: "sqlite" }),
  identity,
  features: [scheduling()],
  events: {
    "invoice.paid": defineEvent<{ invoiceId: string }>()
  },
  on: {
    scheduling: {
      "booking.confirmed": async ({ data }) => {
        await sendConfirmation(data.booking)
      }
    },
    app: {
      "invoice.paid": async ({ data }) => {
        await sendReceipt(data.invoiceId)
      }
    }
  }
})

await app.emit("invoice.paid", { invoiceId })
```

The [outbox](../README.md#events) saves the event and delivers it to every listener. Only failed handlers run on retry.

## Saving an event with the app's own write

Pass the app's writes as `batch`, so an invoice is never paid without its event, or the other way around. It's the list
that Drizzle's `db.batch` takes, and the same code works on every database:

```ts
const isSent = and(eq(invoices.id, invoiceId), eq(invoices.status, "sent"))

const isPaid = await app.emit(
  "invoice.paid",
  { invoiceId },
  {
    batch: [
      db.update(invoices).set({ status: "paid" }).where(isSent),
      db.insert(invoiceHistory).values({ id: crypto.randomUUID(), invoiceId, type: "paid" })
    ],
    request,
    waitUntil
  }
)
if (!isPaid) {
  throw new Error("Someone else just changed this invoice.")
}
```

- **Either all of it is saved, or none of it.** When a write fails, `app.emit` throws the database's error and no event
  goes out. When the server stops right after saving, the next `app.deliverEvents()` sends the event.
- **Nothing is saved when nothing changed.** The first write decides. On the second of two clicks on "Mark as paid" it
  changes no row, so the history and the event aren't saved either, and `app.emit` returns `false`. That also works for
  a form that's sent twice, with `onConflictDoNothing()`, or `ignore()` on MySQL.
- **The list takes Drizzle's inserts, updates and deletes**, without `await`. With anything else in it, `app.emit`
  throws and saves nothing. An async function that the app calls in the list has started by then, so pass the write
  itself.
- **The app makes the ids** that the event names, since its data has to be known before the writes run.

D1, libSQL, Neon over HTTP and `sqlite-proxy` with a batch callback save the list in one `batch()`. Other drivers use
one transaction. That includes SQLite drivers that answer at once, such as better-sqlite3, Bun's and the one for Durable
Objects.

An app that gave Drizzle a query cache calls `db.$cache.invalidate({ tables: [invoices, invoiceHistory] })` afterwards,
because Drizzle doesn't see which tables these writes changed.

## Which organization an event is about

An event of the app's own can say which organization it's about, so features that
[hear every event](../README.md#hearing-every-event) get it too:

```ts
events: {
  "invoice.paid": defineEvent<{ invoice: Invoice; cardFingerprint: string }>({
    getOrgId: ({ invoice }) => invoice.orgId,
    getSubjects: ({ invoice }) => [{ subjectType: "invoice", subjectId: invoice.id }],
    isRestricted: ({ invoice }, { subjects }) =>
      subjects.isRestricted({ subjectType: "invoice", subjectId: invoice.id }),
    omit: ["cardFingerprint"],
    example: { invoice: exampleInvoice, cardFingerprint: "" }
  })
}
```

Only `getOrgId` is needed. The options are the same
[as for a feature's events](../README.md#which-organization-an-event-is-about). An event without them reaches only the
handlers that name it.

## In a transaction of the app's own

An app that reads, decides and writes in one transaction passes that as `tx`:

```ts
const actor = await identity.getActor(request)

await db.transaction(async (tx) => {
  const [invoice] = await tx.update(invoices).set({ status: "paid" }).where(isSent).returning()
  if (invoice) {
    await app.emit("invoice.paid", { invoiceId: invoice.id }, { tx, actor })
  }
})
```

- When the transaction is undone, so is the event.
- The event goes out with the next `app.deliverEvents()`, because only the app knows when its transaction is done. It
  takes the oldest events first.
- An app that can't wait for its scheduled job calls `app.deliverEvents({ scheduled: false })` right after the
  transaction. Without `scheduled: false`, the features also do their own [scheduled work](../README.md#scheduled-work),
  such as retries, and somebody's page could wait 30 seconds or longer for that.
- `request` and `waitUntil` don't go with `tx`. Reading the actor could wait for the transaction, so do that first.
- Without `tx`, an event sent inside a transaction is saved on its own, and stays when the transaction is undone.
- D1 and Neon over HTTP have no such transactions. Use `batch` there.
- better-sqlite3, Bun's SQLite driver and Durable Objects don't wait for an async transaction, so its writes can be
  saved without the event. `app.emit` refuses `tx` there, so use `batch`.

## Options

| Option        | What it does                                                                                       |
| ------------- | -------------------------------------------------------------------------------------------------- |
| `request`     | Names whoever is signed in to the request                                                          |
| `actor`       | Names this user. With neither, the event names nobody                                              |
| `author`      | Names someone else, such as a guest or a system job. `null` names nobody, and leaves the actor out |
| `createdAt`   | When it happened, for an import                                                                    |
| `silent`      | Tells whoever listens to stay quiet, so notifications skip the event                               |
| `waitUntil`   | Keeps delivery running after `app.emit` returns. Without it, `app.emit` waits for delivery         |
| `later`       | Leaves the event for the next `app.deliverEvents()`                                                |
| `availableAt` | Leaves the event until then, such as for a reminder                                                |
| `batch`       | The app's own writes, saved with the event                                                         |
| `tx`          | The app's own transaction, to save the event in. Not together with `batch`                         |

## Listening

- `on` has the handlers for each feature's events under its id, and those for the app's own under `app`. The data's type
  comes from the features and from `events`, so a name that doesn't exist doesn't compile.
- A handler gets the event and the same context as a feature's: `db`, `identity`, `subjects`, `emit`, `waitUntil` and
  `canStart`. Its `emit` sends the app's own events, and keeps who did it and `silent`. Use it there in place of
  `app.emit`.
- `waitUntil` keeps work running after the handler is done, and is `undefined` when whoever delivers the event gave
  none.
- `canStart()` says whether there's room for more of a long job. Leave the rest for the next run once it's `false`.
- If a handler fails, the others can still finish and queue work for the next run. A missing handler stays pending and
  reports its ID through `onError` on each retry. A crash before the outbox saves progress can repeat a delivery, so use
  the event ID to recognize work you've already done.
- A handler that calls `app` needs braces, as in the example. TypeScript can't work out the type of a short one that
  returns what `app` gives.
- A feature listens to the app's own events the same way, with `on: { app: { … } }`.

## Names and types

- The type in `defineEvent<…>()` is what `app.emit` takes. The editor suggests the events' names, and then the fields of
  that event's data. A wrong name doesn't compile, and neither does a field that's missing, misspelled or of another
  type. Without a type, the data is `unknown`, so anything can be sent.
- `app.emit` returns `Promise<boolean>`. It's `false` only when the first write in `batch` changed no row. What handlers
  return isn't passed back, since they can run later, and more than once.
- `app.$Infer.Events` has the app's own events next to its features', with `feature: "app"`. No feature can have the id
  `app`, so a feature and the app can both have an event of the same name. Two that say which organization they're about
  can't, in an app with a feature that hears every event.
- Events are kept as JSON, so dates arrive as text, and the types of the app's own events say `string` for them.
  `bigint` and binary values can't be sent.
- An event that nobody listens to isn't saved, and its actor isn't looked up. Neither is one saved that no feature which
  hears every event wants. What's in `batch` is saved all the same, with the same answer.
