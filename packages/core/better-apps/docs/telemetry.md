# Telemetry

An app can see what Better Apps does in the tools it already uses for monitoring: how long each call took, which queries
it made, and what failed. It's off until the app turns it on, and nothing is ever sent to us.

## Turn it on with OpenTelemetry

Pass what the app already uses from `@opentelemetry/api`:

```ts
import { metrics, trace } from "@opentelemetry/api"
import { createBetterApps, openTelemetry } from "better-apps"

const app = createBetterApps({ database, identity, features, telemetry: openTelemetry({ trace, metrics }) })
```

The app's own OpenTelemetry setup decides where it all goes. Start it before the first call, since metrics from before
that aren't recorded. For only spans or only metrics, pass only that one. Spans are inside whatever the app was
recording at the time, such as its span for the request, as long as that setup has a context manager.

## Turn it on with Cloudflare's own tracing

Workers has tracing built in, so no package is needed. It has spans and no metrics:

```ts
import { createBetterApps, workersTracing } from "better-apps"
import { tracing } from "cloudflare:workers"

const app = createBetterApps({ database, identity, features, telemetry: workersTracing(tracing) })
```

Turn on traces in the Worker's `observability` settings to see them. Cloudflare records none while a Worker runs on your
own computer.

## What is recorded

A **span** is one piece of work, with its start, its end and what it was part of. There's one for each of these:

| Work                                  | Name, such as                      | Attributes                                                                                                    |
| ------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| A call, over HTTP or from server code | `comments.createThread`            | `better_apps.feature`, `better_apps.call`, `better_apps.source` (`http` or `api`)                             |
| A route                               | `shortLinks.open`                  | `better_apps.feature`, `better_apps.route`                                                                    |
| A database call                       | `findMany btap_comments_thread`    | `db.operation.name`, `db.collection.name`, `db.response.returned_rows`, `db.operation.batch.size`             |
| Handling an event                     | `webhooks handles comment.created` | `better_apps.feature`, `better_apps.event`, `better_apps.attempt`                                             |
| A feature's scheduled work            | `webhooks scheduled`               | `better_apps.feature`                                                                                         |
| A question to the sign-in provider    | `identity.getUsers`                | `better_apps.user_count`, for the questions that name people                                                  |
| Sending a webhook                     | `webhooks.send`                    | `better_apps.feature`, `better_apps.destination_type` (`url` or a kind of queue), `http.response.status_code` |
| Asking file storage for something     | `attachments.storage.get`          | `better_apps.feature`                                                                                         |
| Making an image preview               | `attachments.preview`              | `better_apps.feature`, `http.response.status_code`                                                            |
| Asking the provider of custom domains | `domains.provider.create`          | `better_apps.feature`                                                                                         |
| A DNS lookup                          | `domains.dns.resolve`              | `better_apps.feature`                                                                                         |
| Asking presence's rooms for something | `presence.rooms.join`              | `better_apps.feature`                                                                                         |

- A batch of writes to several tables is called `batch`, without a table.
- A webhook call to a queue is one span, however many events it carries.
- Reading a file from storage ends when its first bytes are there, so sending it on to the browser isn't in the span.
- An upload that the browser breaks off, or that has the wrong size, is a failed `attachments.storage.put`.

A **metric** is a number over time, for charts and alerts. There are two, both in seconds:

- `better_apps.call.duration`: how long calls take, by feature, call and source.
- `better_apps.event.duration`: how long features take to handle an event, by feature and type of event.

### What failed

Spans and metrics of work that failed have `error.type`: the error's code, such as `NOT_FOUND`, or its class when it has
no code, such as `TypeError`. A webhook that was refused has the status it got, or why there was no answer, such as
`TIMEOUT`.

A span is also marked as failed, except when a call or a route only refused someone, such as for a record that isn't
there. That's no reason for an alert.

## What is never recorded

What people write, names, emails, addresses, a query's values, an error's message, and ids of people, organizations or
records. An app that wants an organization's id next to these puts it on its own span for the request, which is around
ours.

## In a feature

The context of an action, a route, an event handler and scheduled work has `measure`, for work of the feature's own,
such as a request to another server. It returns what the work returns:

```ts
const response = await measure("convert", async (span) => {
  const answer = await fetch(converter, { method: "POST", body: file })
  span.setAttributes({ "http.response.status_code": answer.status })
  if (!answer.ok) {
    span.fail(String(answer.status))
  }
  return answer
})
```

- The span's name starts with the feature's id, such as `documents.convert`.
- Work that throws has failed. `span.fail(code)` says so for work that doesn't throw.
- Never pass what people write, names, addresses or ids to `setAttributes` or `fail`. Everyone who sees the app's
  monitoring sees those.
- Without telemetry, `measure` only does the work.

## When the monitoring fails

An error in the monitoring itself never stops a call or runs it twice. The app hears of the first one through `onError`.
