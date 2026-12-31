# Better Booking spec

What Better Booking does, for whoever changes it. The [README](../README.md) says how to run it.

People who teach, coach or advise use it to offer two things:

- **One-on-one meetings.** A guest picks a time that suits them, once or every week.
- **Classes.** A host sets the dates, and guests sign up for some of them or the whole course.

Both can be in a room at one of the places an organization teaches. The app keeps two things out of the same room at
once.

## What's real and what isn't

| Part                                     | Now                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------ |
| Accounts, organizations and roles        | Real, with [Better Auth](https://www.better-auth.com)                    |
| Event types, classes, bookings and hours | The scheduling feature                                                   |
| Rooms, and when each is free             | The scheduling feature, as resources with their location's hours         |
| Names, addresses and photos of locations | The app's own tables, with photos in the attachments feature             |
| Domains                                  | The domains feature, with a pretend DNS provider on your machine         |
| Short links and clicks                   | The short links feature                                                  |
| Files                                    | The attachments feature, in R2                                           |
| Emails to guests                         | Sent with Void's email, which keeps them in a local inbox in development |

Open times, seats, turns, waitlists and who can change what all come from the scheduling feature, and the pages show its
answers. So does when each room is taken or closed. The app only puts that into words, and picks which room to offer. It
adds four things of its own to the feature:

- which location a room is in, and how many people it fits
- the last part of each booking page's address, which it makes from the name
- a class's question with its answers, and the short link that someone came from
- who can open a class's files, since scheduling can't say yet who has a place in a class

## People and roles

People belong to organizations, and everything belongs to one organization. Someone in several switches between them
from the menu at the top of the sidebar, and makes another there. Someone new names their organization when they create
an account. Whoever makes an organization owns it.

| Who             | Can                                                                                                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner and admin | Change everything                                                                                                                                                     |
| Member          | See everything but who's in other people's classes. Change what they alone host, their hours and their links. Pick rooms for what they host, but not change locations |
| Guest           | Book without an account. See and change their own bookings, on the browser they booked in or from the email                                                           |

A guest's browser gets an anonymous session when they book, which lasts 30 days. Each booking's email has a short link
that opens it anywhere, and whoever has the link can change the booking.

## Addresses

| Address                                      | What's there                                       |
| -------------------------------------------- | -------------------------------------------------- |
| `/`                                          | The calendar                                       |
| `/bookings`, `/event-types`, `/availability` | The other host pages, with `/links` and `/domains` |
| `/locations`, `/locations/{id}`              | Where the organization teaches                     |
| `/classes/{id}/check-in/{dateId}`            | Check-in, for a phone at the door                  |
| `/sign-in`, `/sign-up`                       | For hosts                                          |
| `/book/{organization}`                       | An organization's booking page                     |
| `/book/{organization}/{name}`                | One event type or class                            |
| `/book/{organization}/bookings`              | The bookings made in this browser, ahead and over  |
| `/s/{code}`                                  | Short links                                        |

On an organization's own domains, the booking page is at `/`, and `/book/{organization}` is left out of every address.
Those domains serve only that organization's booking pages and links. Host pages stay on the app's address.

On your machine, a custom domain such as `book.example.com` opens at `book.example.com.booking.localhost`, and
`btap.app` opens at `btap.app.booking.localhost`.

## Locations and rooms

A location is a building with a name, an address, a line about how to find it, a photo and opening hours. Its rooms each
have a name, a photo and how many people they fit, not counting whoever teaches. Owners and admins add, change and
remove them.

- A room holds one thing at a time. When a location is closed, so are its rooms.
- **Guests can never book a room that's taken or closed.** They only see times when it's free.
- **Hosts are warned, and can go on.** The page says what's in the way, such as another class or the hour the building
  closes, and the button then ends in "anyway".
- A class can be in a room that fits its seats. Smaller ones are left out until the host asks to see them.
- A new class shows on how many of its dates each room is free. Where the picked one isn't, the host puts those dates in
  another room, skips them or keeps the room anyway. The class itself goes by the room that most of its dates are in.
- **A class and all of its rooms are saved together, or not at all.** When someone just took one of them, the page says
  so and shows which dates need another. Once a host keeps a room anyway, nothing that was added since stops it either.
- One date of a class, or one lesson, can move to another room without changing the others.
- Everyone coming gets an email when the place changes, whether that's another room, an address or a video link. It
  names their dates that are somewhere else now, in one email also when those are in different rooms.
- Everyone in the organization sees when each room is taken, and by what. Where a class is, when that isn't public, only
  its host, owners, admins and the people with a seat see. For others, its room is only "Taken" then.
- A day can have more than one part, such as before and after lunch, and some dates can have other hours or be closed.
  What's booked by then stays.
- **A room can't be removed while someone is still expected in it.** The page shows what's in the way, each with a link
  to where it gets another room. A location goes with all its rooms, or not at all.
- What was in a removed room before stays on the calendar, without a room.
- An organization can have up to 100 rooms.

The calendar shows a day of all rooms next to the week of all hosts. A location's page shows what its rooms have today,
its hours and the days it's closed. Without any locations, none of this shows, and event types and classes only have a
place to type.

The booking page shows the locations that something public is at, with their photos and whether they're open. With
several, picking one shows only what's there. A guest's booking says which room each date is in, marks the dates that
are in another one than usual, and has the address, a map and a calendar file.

## Event types

An event type is something people book one-on-one.

| Setting                | Choices                                                                                         |
| ---------------------- | ----------------------------------------------------------------------------------------------- |
| Room or where          | A room, or an address or a call. Guests see it once they've booked, or before when it's public. |
| Hosts                  | One person, or several who take turns, share evenly or attend together                          |
| Length and break after | In minutes. The break keeps the host free after each booking.                                   |
| Notice                 | How long before the start people can still book                                                 |
| How far ahead          | Up to a year. In a weekly booking, only the first date has to be within it.                     |
| Most in a day          | For each host, or no limit                                                                      |
| Host confirms each one | A booking waits for a host's answer, and holds its time until then                              |
| Can repeat weekly      | The most weeks in one booking. When some weeks are taken, the page offers the others.           |
| Guests can add files   | When they book. They can add files to a booking later either way.                               |

**Open times** are inside the host's hours, clear of everything else they host, when the room is free, and within the
notice and how far ahead. Hosts and whoever runs the organization can book past those two limits, for themselves and for
others.

- **Taking turns:** whoever was booked longest ago is next, of those who are free.
- **Sharing evenly:** the half who were booked most recently show no times until it's their turn.

An event type or class that's turned off isn't on the booking page. An archived event type can't be booked and has its
own list, where it can be restored. What's booked already stays. An address stays the same when the name changes.

## Hours

**Nobody can be booked until they set their hours.** Each person's hours have a time zone, days of the week, and changes
for some dates: other hours, or time off. A changed date replaces that day's usual hours.

Hosts pick hours from a list of quarter hours. A day has up to four parts, such as before and after lunch, and the lists
only offer times that keep them in order. Everyone sees each other's hours, and owners and admins can change them.

**Times show in the time zone of whoever looks.** Hosts see the zone of their own hours. Guests see their browser's, and
can pick another on the booking page. Emails use the one they booked in.

## Classes

A class repeats on days of the week until a date, without the days off that the host picks when making it. The form
shows every date it gets, before anything is saved. It has a host, a room or another place, a number of seats and, if
the host likes, a question for people to answer. The host sees each person's answer beside their name. The place shows
on the booking page when the host says so, and otherwise once people have a seat.

- People sign up for any of its dates, or for the whole class. The host picks which when making it.
- A date that someone can't sign up for says why, such as that sign-up has closed or that they're already in it.
- When a date is full, people can join its waitlist. Seats that open, or that a bigger class adds, are held for whoever
  has waited longest, and they get an email to take it in time. A host can also give someone a seat, even when that's
  more people than seats.
- A host can move or cancel one date without changing the others, and bring a cancelled one back. Everyone on it gets an
  email when it moves, is cancelled or comes back. Whoever was still waiting for a seat on that date isn't on it when it
  comes back. People waiting for a whole class still are.
- Editing a class changes its details on every date ahead, and leaves the dates where they are. Another room is for all
  of them too, except the ones that were given a room of their own.
- Someone in the whole class can say that they can't make one of its dates, and keeps their seat.
- On the day, a host marks who came and can add someone who walks in.

## Changing a booking

| Who   | Change               | What happens                                                                                     |
| ----- | -------------------- | ------------------------------------------------------------------------------------------------ |
| Guest | Moves a date         | It moves to a time the same hosts have free. If the host confirms each one, they're asked again. |
| Guest | Moves a class date   | They get a seat on another date of the class, when it has one.                                   |
| Guest | Cancels a date       | Its time or seat opens up. The other dates stay.                                                 |
| Host  | Asks to move a date  | It stays where it is. The guest can accept, pick another time or keep it.                        |
| Host  | Cancels dates        | The guest gets an email with the host's reason, if there is one.                                 |
| Host  | Confirms or declines | The guest gets an email.                                                                         |
| Host  | Changes the place    | Everyone coming gets an email that says where it is. The time stays the same.                    |

Guests also get an email when they book, sign up, join a waitlist, are offered a seat or miss it. When a booking gets
another email address, the new one gets an email with a link, and the link in earlier emails stops working. A booking
counts even if its email fails, which is only logged, without the address. Hosts don't get emails: they see changes in
the calendar and in their bookings.

Hosts' bookings are in four lists: upcoming, to confirm, past and cancelled.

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

| Where             | Who can add them                       | Who can open them                          |
| ----------------- | -------------------------------------- | ------------------------------------------ |
| A lesson booking  | Its guest, its host, owners and admins | Its guest and everyone in the organization |
| A seat in a class | Its guest, its host, owners and admins | The same people                            |
| A class           | Its host, owners and admins            | Anyone with a seat and the organization    |

Bookings are seen by the same people as their files: everyone who works there sees who has a lesson and when, and only a
class's host, owners and admins see who's coming to it.

A location and its rooms have one photo each. Owners and admins add them, and anyone can see them, since they're on the
booking page. A photo can be a JPG, PNG, WebP or AVIF of up to 10 MB.

Other files can be PDFs, pictures, audio and plain text, up to 10 MB each. They go through the app and never straight to
storage. Uploads that never finish are removed.

## Look

The app uses stock shadcn components in the Vega style. Teal is the only accent, amber marks what needs attention, and
people show as initials. It follows the system's light or dark appearance until someone picks one.

Where a page has little room, tables become lists. On a phone, the sidebar also opens from a menu, and a guest's next
step stays at the bottom of the screen.

Buttons say what they do, such as "Cancel this date". Anything that cancels, deletes or removes asks first, and says who
it affects.

## Sample data

The sample organization is Hollis Street Music, with Ada as owner, Grace as admin and Omar as member. It teaches at two
locations with three rooms each, and has seven event types, seven classes, a few months of bookings, five short links
with a month of clicks, two domains of its own and a free one. Alan's organization, Globex, is empty.

The samples load once, into an empty database, in development or when `BOOKING_DEMO` is `true`. Their dates move by
whole weeks to the week the app first starts in. A deployed app with real domains leaves the sample ones out. They're in
[`src/demo`](../src/demo).

## Not in the app

Left out on purpose: payments, calendar sync, invitations to an organization, and reports.

Left out because the features don't have it yet:

- how many bookings each list or link has
- which host is next
- signing up for some of a class's dates at once, and not all of them
- a booking opened from its email in the list of that browser
- adding files to a booking from another device than the one that booked it

The scheduling feature also sends reminders and messages about invitations and changed details. The app doesn't email
anyone about those.
