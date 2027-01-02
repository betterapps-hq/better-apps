# Components for domains, webhooks and short links

Part of the [components spec](spec.md). **This is a design. Nothing of it is built.** [How they're built](building.md)
has what they share.

## Domains

From `@better-apps/domains/components`. **Setting up a domain takes several steps and often several days**, with a wait
in the middle and another company's website. So it's several components, and each can be on a page of its own.

| Component        | Shows                                                                 | Hook                                    |
| ---------------- | --------------------------------------------------------------------- | --------------------------------------- |
| `DomainSettings` | The whole screen: the list, a way to add one, and the one that's open | `domainsRepository.views.useDomains`    |
| `DomainList`     | An organization's domains, with their state                           | `domainsRepository.views.useDomains`    |
| `DomainStatus`   | One word for where a domain is, such as "Waiting for DNS"             | The domain's `status` and `certificate` |
| `AddDomain`      | A field for an own domain, or a name under the app's                  | `add`                                   |
| `DomainSetup`    | What's left to do for one domain, step by step                        | The domain                              |
| `DnsRecords`     | The records to add, each with a copy button and whether it was found  | The domain's `records`                  |
| `DnsRecord`      | One of them                                                           | None                                    |
| `CheckDomain`    | "Check now", and when the next check is                               | `check`, `nextCheckAt`                  |
| `PrimaryDomain`  | Picks the one that links use                                          | `setPrimary`                            |
| `RemoveDomain`   | Asks first, then removes it                                           | `remove`                                |

```tsx
<DomainSettings />

<DomainSetup domainId={id} />
```

### What the setup says

| Domain                                     | It says                                                                   | To do                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `pending`, before the first check          | "Add these records where you manage this domain"                          | Copy them                                                  |
| `pending`, with some found                 | "2 of 3 records found"                                                    | The one that's missing                                     |
| `pending`, with all of them found          | "Your records are right. We're making your certificate"                   | Nothing                                                    |
| `active`                                   | "Ready", with a link to it. Also while its certificate is renewed         | Nothing                                                    |
| `certificate` is `stalled`                 | "Your certificate couldn't be renewed", with why. The old one still works | What the reason says                                       |
| `pending` again, `certificate` is `failed` | "Your domain stopped working", with why                                   | What the reason says                                       |
| `failed`                                   | Why, in words, from `error`                                               | Put it right, and check again, which starts another 7 days |

- **A record that has the wrong value and one that isn't there look different to someone**, but both are `found: false`.
  The step says to check for a typing mistake, and that a change can take a day to be seen.
- **`found: null` is "Not checked yet"**, never "Missing".
- **Names are shown whole**, and the step says that some DNS providers add the domain themselves, so only the first part
  goes in there.
- "Check now" works once in 10 seconds. Until then the button says when.
- **The server checks by itself**, first after a minute and later every few hours. An open page looks for news after
  `nextCheckAt`. The setup says that someone can close it.
- A domain that isn't connected after 7 days is `failed`. The setup says so from the start.
- **Someone who can't manage domains** sees the list and no buttons.
- When someone else has the subdomain already, `AddDomain` says so at the field.

**For later:** instructions for each DNS provider, sending the records to whoever manages the domain, and
[what uses a domain](spec.md#what-features-need-first) before it's removed. Until then, removing one says that links on
it stop working.

## Webhooks

From `@better-apps/webhooks/components`.

| Component                           | Shows                                                          | Hook                                            |
| ----------------------------------- | -------------------------------------------------------------- | ----------------------------------------------- |
| `WebhookSettings`                   | The whole screen, with everything below                        | All of them                                     |
| `DestinationList`                   | Where events go, and how each is doing                         | `useWebhookDestinations`                        |
| `DestinationForm`                   | An address or a queue, and which events                        | `create`, `update`, `useWebhookQueueTypes`      |
| `EventTypePicker`                   | The events to choose from, in groups, with an example of each  | `useWebhookEventTypes`, `useWebhookEventType`   |
| `DestinationDetails`                | One destination: its state, its secrets and its log            | `useWebhookDestination`                         |
| `DestinationStatus`                 | "On", "Paused", or that it's failing and what waits            | The destination                                 |
| `SecretField`                       | A new secret, once, with a copy button                         | What `create` or `rotateSecret` returned        |
| `SecretList`                        | Each secret, how long it's used, "Make a new one" and "Remove" | `useWebhookDestination`                         |
| `SendTest`                          | Sends a test, and shows what came back                         | `sendTest`                                      |
| `DeliveryLog`                       | What was sent, by state and date                               | `useWebhookDeliveries`                          |
| `DeliveryDetails`                   | One delivery: what was sent, each try and each answer          | `useWebhookDelivery`                            |
| `RecordDeliveries`                  | What was sent about one record, such as an invoice             | `useWebhookDeliveries` with a record            |
| `ConnectionList`, `ConnectionSetup` | Webhooks that come in from a customer's own system             | `useWebhookConnections`, `useWebhookConnection` |
| `ReceivedEventLog`                  | What came in, and "Handle again"                               | `useReceivedEvents`, `useReceivedEvent`         |

```tsx
<WebhookSettings />

<RecordDeliveries record={{ subjectType: "invoice", subjectId }} />
```

- **A secret is shown once.** `SecretField` says so, and closing it asks whether it was copied. It's never kept in the
  page's store.
- **Making a new secret says that both work for 24 hours**, so nothing breaks while the other side changes it. "It
  leaked" ends the old one at once, and says what that does.
- **A paused destination says why and what waits:** "Paused, because it accepted nothing for 3 days. 212 events are
  waiting." Turning it on sends them.
- One that's `disabled` says that what was waiting failed, and that new events are left out. What failed can be sent
  again from its log.
- **A test can take 15 seconds.** The button says that it's waiting for an answer, and then shows the code, the time and
  the first part of what came back.
- **What came back is shown as text**, never as a page, since somebody else wrote it.
- A record in the log has its id. The app gives it a name and a link with `renderRecord`.
- The log is a list to a screen reader and on a phone, and a table where there's room.

## Short links

From `@better-apps/short-links/components`.

| Component      | Shows                                                           | Hook                                                                        |
| -------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `ShareDialog`  | A record's links, and making one: for anyone, or for one person | `shortLinksRepository.views.useLinks`, `shortLinksRepository.useCreateLink` |
| `ShareButton`  | Opens it                                                        | None                                                                        |
| `CopyLink`     | An address with a copy button                                   | None                                                                        |
| `LinkList`     | Every link someone manages, with its clicks                     | `shortLinksRepository.views.useLinks`, without a record                     |
| `LinkSettings` | One link: its address, when it ends, and turning it off         | `update`, `remove`                                                          |
| `LinkClicks`   | Clicks by day, and by country, site or address                  | `clicksByDay`, `clicksBy`                                                   |
| `LinkQrCode`   | The address as a QR code, to save as a picture                  | None                                                                        |
| `SignInNotice` | "Sign in to see this", for a link that asks for it              | `shortLinksRepository.useNeedsSignIn`                                       |

```tsx
<ShareDialog record={{ subjectType: "design", subjectId }}>
  <ShareButton />
</ShareDialog>
```

- **What a link gives away is said in a sentence before it's made:** "Anyone with this link can see this design", or
  "Only Kim can open this, after signing in".
- **A link for one person has no address to copy**, once it's made, when having it is all it takes to be that person.
  `ShareDialog` says who it's for, and the app sends it to them.
- **Making a link and copying it are one press**, since that's what most people came for. When the browser doesn't allow
  copying, the address is selected instead.
- "Stop sharing" is one press for each link, and says that it stops for everyone who has it.
- **A code that's taken says so at the field.**
- `LinkClicks` is a chart with the same numbers in a table, for a screen reader and for anyone who wants them. The chart
  is drawn by us, without a library.
- `LinkQrCode` is the only part that needs new code. It makes the picture in the browser, so no address goes to another
  service.
