# Better Forms spec

What Better Forms does, for whoever changes it. The [README](../README.md) says how to run it.

An organization makes a form, people answer it without an account, and the team reads the answers together. It's for
simple forms, with all questions on one page.

## What's real and what isn't

| Part                                 | Now                                                                        |
| ------------------------------------ | -------------------------------------------------------------------------- |
| Forms, questions and answers         | The app's own tables and code, with Drizzle on D1                          |
| Accounts, organizations and roles    | Real, with [Better Auth](https://www.better-auth.com) on the same database |
| Short links, opens and private links | The short links feature                                                    |
| Domains                              | The domains feature, with a pretend DNS provider on your machine           |
| Photos, documents, covers and logos  | The attachments feature, in R2                                             |
| Emails                               | None yet. The app says so by leaving out what needs them.                  |
| Copies of answers for other apps     | The webhooks feature                                                       |

## People and roles

People belong to organizations, and every form belongs to one. Someone in several switches between them from the menu at
the top, and makes another there. Someone new names their organization when they create an account, and owns it.

| Who             | Can                                                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Member          | Make, change, publish and close forms, share them, and read the answers                                                                          |
| Owner and admin | Also delete forms and answers, and manage the brand, domains, people, settings and which apps get copies. Only an owner deletes the organization |
| Whoever answers | See a form that's open, without an account, and their own answer                                                                                 |

Members don't see what they can't use: the Domains tab, the brand and the settings, copies for other apps, and any way
to delete.

Invitations are links to copy and send. Each one only works for the address it was made for, for 7 days. Whoever opens
it makes an account there and goes straight to the team.

## Addresses

| Address                                  | What's there                                         |
| ---------------------------------------- | ---------------------------------------------------- |
| `/`                                      | The forms, with `/people` and `/domains` beside them |
| `/new`                                   | The templates                                        |
| `/brand`, `/settings`                    | The organization's brand and settings                |
| `/forms/{id}/questions`                  | The editor, with `/share` and `/answers` beside it   |
| `/forms/{id}/copies`, `/copies/{app}`    | Who gets copies of answers, and one app's copies     |
| `/forms/{id}/answers.csv`, `/photos.zip` | Downloads                                            |
| `/sign-in`, `/sign-up`, `/join/{id}`     | For the team                                         |
| `/f/{organization}/{form}`               | A form, for whoever answers                          |
| `/f/{organization}/{form}/answers/{id}`  | One's own answer                                     |
| `/s/{code}`                              | Short links                                          |
| `/terms`, `/privacy`                     | The app's terms and its privacy page                 |

On an organization's own domains, its forms are right behind the domain, such as `forms.example.com/volunteer`. Those
domains serve only its forms, its links and its people's own answers.

## Making a form

A form starts blank, from a template or as a copy of another. A new one has one question ready. The questions are a
plain list with the phone's version beside it, or the computer's.

| Kind            | People see                                         | What's checked, besides "required"              |
| --------------- | -------------------------------------------------- | ----------------------------------------------- |
| Short text      | One line                                           | Up to 200 characters                            |
| Long text       | A box that grows                                   | Up to 5,000 characters                          |
| Email           | One line, with the right keyboard on a phone       | That it looks like an address                   |
| Number          | One line, with the number keyboard on a phone      | A lowest and highest, if set                    |
| Date            | A date picker                                      | A first and last day, if set                    |
| One choice      | Large buttons, each with a small picture if picked | That it's one of the options                    |
| Several choices | Large buttons                                      | That they're among the options                  |
| Dropdown        | A list to search                                   | That it's one of the options                    |
| Rating          | Five stars or hearts                               | 1 to 5                                          |
| File            | Photos, documents or anything                      | Its kind, up to 10 MB each and 10 for an answer |
| Agreement       | A checkbox, off at first                           | Nothing more                                    |

- Questions move by dragging, or with the arrow keys from their handle.
- A pasted list becomes a question for each line, with its kind guessed from its words. In a question's options, it
  becomes options.
- A form can have 100 questions, and a question 50 options. The editor says so when a pasted list doesn't fit.
- Changes save as someone types. When two people change the same form, the second is told, and nothing is overwritten.
- **People keep seeing the published form** until someone presses "Publish changes". Changes can also be dropped, which
  goes back to what people see. Nobody outside the team can open a cover photo before it's published.
- A form needs a name before it's published, and every question needs its words and limits that someone can meet. The
  page goes to what's missing.
- A question keeps its id when its words change, so its answers stay together. A removed one stays in the answers that
  have it, and "Undo" puts it back.
- The thank-you page has the organization's own words, and shows the answer or not.

## Answering

- What someone types stays in their browser until it's sent, so a closed tab loses nothing. When the team changes a
  question in the meantime, an answer that it can't take anymore is left out.
- Files upload in the meantime. Pressing "Send" before they're in is fine: the answer goes as soon as they are.
- Without a connection, the answer waits on the page and is sent once there is one. The same goes for a site that's too
  busy.
- **An answer counts once.** The browser makes a secret for it before it's sent, so sending it again gives the same one
  back. Someone who only knows an answer's address can't get its private link that way.
- An answer is checked against the questions its sender saw, also when the form changed since.
- A question is checked when someone leaves it, and stops being wrong as soon as it's fixed.
- Up to 60 answers in 10 minutes come in from one network. Only a hash of its address is kept, for about an hour. After
  that, the page sends the answer again by itself.
- A hidden field catches programs that fill in everything.

People get a guest session only when they add a file, because the attachments feature needs to know whose it is.

## Changing an answer

The thank-you page has a private link to the answer, which nobody can guess and which shows nothing else. It works while
the form is open, unless the form turns it off. It shows the questions that person answered, even when the form changed
since. The team sees the answer as it is now, marked "Changed", with what each question said before.

## Reading the answers

- **List:** each answer with its photo, and the picked one beside it. A search looks in every answer. It lists up to
  5,000. Older ones are in a search or the spreadsheet.
- **Charts:** answers for each day, each choice, the ratings with their average, and where answers came from. A question
  that changes from one of these to another, such as from a choice to a rating, starts its chart again.
- **Table:** a column for each question, with the photos in it. Everyone picks their own columns.

The page keeps itself up to date: while it's open, it asks every 5 seconds whether there's something new. The CSV file
has a column for each question, and all photos can be saved at once. Deleting an answer deletes its files. Deleting a
form or an organization asks for its name first.

A pink slip under an answer says which apps have a copy of it, for owners and admins.

## Sharing

Publishing gives a form an address, a short link and a QR code. Each poster or newsletter can have a link of its own,
with an ending someone picks. The page shows how often each was opened and how many answers it brought. A link can be
renamed, or turned off without changing the form. The poster takes the form's cover and colors, and words of its own,
and prints on one page.

A form can get another address. The ones it had keep working.

**A closed form** says so in the organization's words and takes no answers. Its links keep working, and nobody gets its
questions anymore.

## Domains

Every organization gets a free address, such as `harbor-repair.btap.app`, and can add domains it owns. The page shows
the DNS records, checks for them and says when a domain works. Forms and short links use the organization's main domain.
When that one is removed, they move to another that works, or to the free address.

On your machine, `btap.app` is `btap.app.forms.localhost`, and a custom domain has `.forms.localhost` behind it. The app
adds the records to its local DNS a moment after the domain, except for one that starts with `soon.`, which stays
waiting.

## Brand

An organization sets its logo and its color once. The app finds the colors in a logo, and takes any other. Forms and
posters follow as soon as they're saved. A form can have a color of its own and a cover photo.

Any color works: writing on a light one turns dark, and buttons use a deeper shade of it. Without a logo, people see the
organization's name. In dark mode the paper stays light.

## Copies for other apps

A form can send its answers to other apps, such as a job board or a calendar. Each app is a webhook, and the page calls
what it gets a copy. **Every answer stays in Better Forms**, whatever happens to its copies.

### Adding an app

An app has a name, and either a web address or a queue at Cloudflare. It hears of new, changed and deleted answers, and
of the form being published or closed when someone picks that.

- Its secret is shown once. The other app checks with it that a copy really comes from Better Forms. An app with a queue
  has none, since only the token gets into the queue.
- A test sends an example. When it doesn't arrive, the page says what the app answered and what's likely wrong, such as
  the end of the address or a missing secret, and tests again once that's changed.
- A new secret leaves the old one working for 24 hours. The page shows the new one the same way.

**An app is for one form or for all of them**, which someone chooses when they add it. "Only this form" is picked at
first. An app for all forms also gets the answers to forms that are made later. It's on the Copies page of every form,
marked "All forms", and changing or removing it there does so for all of them. Its own page says which form each answer
is from, and it can also hear of a form being deleted.

In the webhook's `metadata`, `form` is the form's id, or `all`. An organization can have 200 apps.

### What's sent

| Event              | When                                                     | What's in it        |
| ------------------ | -------------------------------------------------------- | ------------------- |
| `response.created` | An answer comes in                                       | The form and answer |
| `response.updated` | Someone changes their answer                             | The form and answer |
| `response.deleted` | An answer is deleted. Its files and private link go next | Only both ids       |
| `form.published`   | A form or its changes are published                      | The form            |
| `form.closed`      | A form stops taking answers                              | The form            |
| `form.deleted`     | A form is deleted. Its answers' files and links go next  | Only its id         |

A form has its id and name. An answer has its id, what the team sees it called, the ending of the link it came by, and
the questions that have an answer, each with its words. A file is only its name. A form's webhooks go when it's deleted,
so only an app for all forms hears of that.

**Deleting an answer also erases what was sent about it.** Its copies leave the log, and what still waits is never sent.
An app that wants to hear of deletions gets only the ids, and one line in the log says that an answer was deleted. The
same goes for a form with all its answers. What an app already has stays there.

[`src/server/events.ts`](../src/server/events.ts) has each event with an example. The
[webhooks feature](../../../packages/features/webhooks/docs/receivers.md) describes the requests and how to check them.

### When a copy doesn't arrive

- **It's sent again by itself for 3 days.** Its page has every try, with what the app answered, what was sent, and when
  the next try is. "Send again" doesn't wait for that.
- **An app that takes nothing for 3 days is paused.** New copies wait until someone turns it on. Then they go out right
  away, and the page shows how what was missing gets there.
- **An app that says it's gone is turned off.** It never gets the answers that come in before someone turns it on, and
  the page says so. What it missed when it said that only goes out with "Send again".
- Missing copies show in red on the Copies tab, on the form in the list of forms, and on the answer. A test that didn't
  arrive isn't counted. An app for all forms counts on each form with what it misses of that one.

The pages show copies of the last 30 days. They look every 5 seconds for what's new.

### What comes from the feature, and what from the app

Each event names the answer and the form it's about, so the log of webhooks can be asked for those. The app looks up
what they're called now, which is how a page can say "Red bicycle, answer 34". Each webhook says how much it misses, so
only the log of one that misses something is read to say which answers those are.

## Sample data

The sample organization is Harbor Repair Café, with Alex as owner, Nadia as admin and Theo as member. It has five forms:
one with changes to publish, one that's closed and one that's still a draft. Alex and Theo are also in Dockside Choir,
which has another brand.

None of the sample forms sends copies, since there's no app to send them to. The README has a
[receiver to try it with](../README.md#send-copies-to-another-app).

The samples load once, into an empty database, in development or when `FORMS_DEMO` is `true`. They're in
[`src/demo`](../src/demo).

## Not in the app

Left out on purpose: payments, signatures, calculations, questions that depend on others, several pages, and answers
that are kept half finished on the server.

Waiting for the email feature:

- a copy of the answer for whoever sent it, and a note for the team
- invitations by email
- confirming an address, changing it, and a forgotten password
- telling the team when a domain works
- a news list, and emails to it
- "Report this form"

What the features don't have yet:

- **A short link can't be right behind a domain.** It's `btap.app/s/library`, and never `btap.app/library`.
- **Nobody can ask whether a link's ending is free.** The app reads the short links table to say so while someone types.
- **The Better Auth adapter's types refuse `user.changeEmail`.** The app doesn't need it until it sends emails.
- **File limits are for every answer.** That one question only takes photos is checked by the app once the answer is
  sent.
- **Webhooks doesn't count how many copies arrived.** The page counts those it has read, such as "100+ arrived".
- **Webhooks doesn't tell the app when a copy arrives.** The pages ask every 5 seconds instead.
- **Past events can't be added to the log**, so the samples have no copies.
