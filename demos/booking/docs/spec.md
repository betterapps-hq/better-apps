# Better Booking spec

What Better Booking does, for whoever changes it. The [README](../README.md) says how to run it.

People who teach, coach or advise use it to offer two things:

- **One-on-one meetings.** A guest picks a time that suits them, once or every week.
- **Classes.** A host sets the dates, and guests sign up for some of them or the whole course.

## What's real and what isn't

| Part                                     | Now                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------ |
| Accounts, organizations and roles        | Real, with [Better Auth](https://www.better-auth.com)                    |
| Domains                                  | The domains feature, with a pretend DNS provider on your machine         |
| Short links and clicks                   | The short links feature                                                  |
| Files                                    | The attachments feature, in R2                                           |
| Emails to guests                         | Sent with Void's email, which keeps them in a local inbox in development |
| Event types, classes, bookings and hours | A stand-in in [`src/scheduling`](../src/scheduling)                      |

The stand-in follows the rules on this page, but reads an organization's whole schedule into memory to do it. Two people
who book the last seat at the same moment can both get it. `@better-apps/scheduling` replaces the folder once it exists.
Both name their records the same way, `scheduling.eventType`, `scheduling.series` for classes and `scheduling.booking`,
so links and files stay where they are.

Every time is London time. The real feature gives each person's hours their own time zone.

## People and roles

People belong to organizations, and everything belongs to one organization. Someone in several switches between them
from the menu at the top of the sidebar, and makes another there. Someone new names their organization when they create
an account. Whoever makes an organization owns it.

| Who             | Can                                                                                                         |
| --------------- | ----------------------------------------------------------------------------------------------------------- |
| Owner and admin | Change everything                                                                                           |
| Member          | See everything. Change the classes and bookings they host and their own hours, and make classes and links   |
| Guest           | Book without an account. See and change their own bookings, on the browser they booked in or from the email |

A guest's browser gets an anonymous session when they book, which lasts 30 days. Each booking's email has a short link
that opens it anywhere, and whoever has the link can change the booking.

## Addresses

| Address                                      | What's there                                       |
| -------------------------------------------- | -------------------------------------------------- |
| `/`                                          | The calendar                                       |
| `/bookings`, `/event-types`, `/availability` | The other host pages, with `/links` and `/domains` |
| `/classes/{id}/check-in/{dateId}`            | Check-in, for a phone at the door                  |
| `/sign-in`, `/sign-up`                       | For hosts                                          |
| `/book/{organization}`                       | An organization's booking page                     |
| `/book/{organization}/{name}`                | One event type or class                            |
| `/book/{organization}/bookings`              | The bookings made in this browser                  |
| `/s/{code}`                                  | Short links                                        |

On an organization's own domains, the booking page is at `/`, and `/book/{organization}` is left out of every address.
Those domains serve only that organization's booking pages and links. Host pages stay on the app's address.

On your machine, a custom domain such as `book.example.com` opens at `book.example.com.booking.localhost`, and
`btap.app` opens at `btap.app.booking.localhost`.

## Event types

An event type is something people book one-on-one.

| Setting                | Choices                                                                          |
| ---------------------- | -------------------------------------------------------------------------------- |
| Hosts                  | One person, whoever's turn it is, or everyone together                           |
| Length and break after | In minutes. The break keeps the host free after each booking.                    |
| Notice                 | How long before the start people can still book                                  |
| How far ahead          | Up to a year. In a weekly booking, only the first date has to be within it.      |
| Most in a day          | For each host, or no limit                                                       |
| Host confirms each one | A booking waits for a host's answer, and holds its time until then               |
| Can repeat weekly      | The most weeks in one booking. A guest sees only times that are free every week. |
| Guests can add files   | When they book. They can add files to a booking later either way.                |

**Open times** are inside the host's hours, clear of everything else they host, and within the notice and how far ahead.
Changed hours on a date replace that day's usual ones, and time off leaves none. When hosts take turns, the one with the
fewest of these bookings that month comes first, then whoever hosted longest ago. Someone without hours of their own is
open Monday to Friday, 9 to 5.

Hosts pick their hours from a list of quarter hours. A day has up to four parts, such as before and after lunch, and the
lists only offer times that keep them in order.

An event type or class that's turned off isn't on the booking page, and nobody can book it. One with bookings still to
come can't be deleted. Its address stays the same when its name changes.

## Classes

A class repeats on days of the week until a date, and can skip some dates. It has a host, a place, a number of seats
and, if the host likes, a question for people to answer.

- People sign up for any of its dates, or for the whole class.
- When a date is full, people can join its waitlist. Seats that open, or that a bigger class adds, go to whoever has
  waited longest. A host can also give someone a seat, even when that's more people than seats.
- A host can move or cancel one date without changing the others. Everyone on that date gets an email.
- Editing a class changes its details and leaves its dates alone.
- At check-in, a host marks who came and can add someone who walks in.

## Changing a booking

| Who   | Change               | What happens                                                                                     |
| ----- | -------------------- | ------------------------------------------------------------------------------------------------ |
| Guest | Moves a date         | It moves to a time the same hosts have free. If the host confirms each one, they're asked again. |
| Guest | Cancels a date       | Its time or seat opens up. The other dates stay.                                                 |
| Host  | Asks to move a date  | It stays where it is. The guest can accept, pick another time or keep it.                        |
| Host  | Cancels dates        | The guest gets an email with the host's reason, if there is one.                                 |
| Host  | Confirms or declines | The guest gets an email.                                                                         |

Guests also get an email when they book, sign up, join a waitlist or get a seat. A booking counts even if its email
fails, which is only logged. Hosts don't get emails: they see changes in the calendar and in their bookings.

## Domains

An organization can take a free address under the app's own zone, which is ready at once, or add a domain it owns. A
deployed app offers free addresses only when it's set up with a zone for them. For an organization's own domain, the
page lists the DNS records to add and checks for them until the domain is ready. Its booking pages and short links use
the primary domain. While none is ready, booking pages use the app's address and short links use `btap.app`.

On your machine nobody can add real records, so the app adds them to its local DNS a moment after the domain. A domain
that starts with `lessons.` stays pending, to show what waiting looks like.

## Short links

A link goes to an event type or a class, with an ending people can choose and a note of where it's shared. The list
shows each link's clicks and the bookings that came from it. The app counts a booking for a link when the guest arrived
with its code in the address, as `?via={code}`.

Links open on the organization's own domain once it has one, and on `btap.app` until then. A link in a guest's email
gives access through a cookie, which browsers only share between names under the same domain. So on a deployed app,
links open on the app's own address in place of `btap.app`.

The short links in guests' emails are the app's own. They aren't in the list, and only hosts who can change a booking
can copy its link.

## Files

| Where     | Who can add them                       | Who can open them                          |
| --------- | -------------------------------------- | ------------------------------------------ |
| A booking | Its guest, its host, owners and admins | Its guest and everyone in the organization |
| A class   | Its host, owners and admins            | Anyone with a seat and the organization    |

Files can be PDFs, pictures, audio and plain text, up to 10 MB each. They go through the app and never straight to
storage. Uploads that never finish are removed.

## Look

The app uses stock shadcn components in the Vega style. Teal is the only accent, amber marks what needs attention, and
people show as initials. It follows the system's light or dark appearance until someone picks one.

On a phone, tables become lists, the sidebar opens from a menu, and a guest's next step stays at the bottom of the
screen.

Buttons say what they do, such as "Cancel this date". Anything that cancels, deletes or removes asks first, and says who
it affects.

## Sample data

The sample organization is Hollis Street Music, with Ada as owner, Grace as admin and Omar as member. It has four event
types, three classes, a week of bookings, five short links with a month of clicks, two domains of its own and a free
one. Alan's organization, Globex, is empty.

The samples load once, into an empty database, in development or when `BOOKING_DEMO` is `true`. Their dates move by
whole weeks to the week the app first starts in. A deployed app with real domains leaves the sample ones out. They're in
[`src/demo`](../src/demo).

## Not in the app

Payments, calendar sync, reminders, emails to hosts, invitations to an organization, time zones other than London, and
reports.
