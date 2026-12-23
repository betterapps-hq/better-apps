# Visitors and shared access

How Better Apps tells who's visiting a record and what was shared with them, including people without an account. The
app decides what that lets them do. [Access grants](../README.md#access-grants) and [Visitors](../README.md#visitors) in
the README cover the calls. This page covers the rules they follow.

## Facts and rules

If two apps could reasonably want different answers, the app decides.

| Better Apps says                                  | The app decides                                    |
| ------------------------------------------------- | -------------------------------------------------- |
| Who's visiting: a user, a named person or a guest | What each of them may do                           |
| What's shared with them on the record             | Whether something needs sign-in, and where that is |
| What the app stored with each share               | What it means                                      |

So a share has no list of roles or permissions to choose from. It has `metadata`: the app's own data, which Better Apps
hands back and never acts on.

For example, anyone with a pass can see a list of saved videos, but has to sign in before adding one. That rule belongs
to the app, in the code that adds a video:

```ts
if (!actor) throw redirect({ to: "/sign-in" })
const { shares } = await app.subjects.getVisitor(list, { actor, request })
const mayEdit = (await lists.isOwner(actor, list)) || shares.some((share) => share.metadata?.canEdit === true)
if (!mayEdit) throw new Response("You can't edit this list.", { status: 403 })
```

## Who's visiting

| Visitor             | How they got in       | What features know                            |
| ------------------- | --------------------- | --------------------------------------------- |
| **A user**          | They signed in        | Their user id                                 |
| **A named person**  | A share made for them | The id and name the share has, on that record |
| **A guest**         | A share for anyone    | A random id, on that record, without a name   |
| **Someone unknown** | A public page         | Nothing                                       |

- **A guest needs no name or email.** Someone who opens a design shared with anyone gives neither. Their id tells them
  apart from the next guest.
- **Signing in wins.** When Bob is signed in and opens something shared with Sam, the share lets Bob see the record, and
  Bob is still Bob.
- **One person at a time.** When a browser has shares made for several people on one record, such as in a shared inbox,
  `shares` keeps the ones for whoever came last. Shares for anyone always stay, and never replace a person.
- **It works the same with any sign-in provider.** Named people and guests come from Better Apps, not the provider.
  `localIdentity` signs every request in as its one local user, so an app on it has neither.

## Authors

`getVisitor` returns the `author` a visitor's writes would belong to:

- **A named person is `external`**, with the share's `person.id`. That id must differ from the id of anyone else the app
  names as an `external` author, such as `pass:42`, since features tell people apart by it.
- **A guest has their own type**, so readers can be shown that nobody checked who they are. Their empty name leaves the
  label, such as "Guest", to the interface and its language. A name they type proves nothing.
- An action's own `actor` and `author` stay `null` for both, so nothing opens up by accident: a feature that never calls
  `getVisitor` treats them as signed out.
- **A page can outlive its visitor.** A session ends in another tab, or another person's link is opened there. So
  comments ask each write from someone without an account to say which author its page showed, and refuse it once that's
  someone else.
- To act for a visitor, server code passes features the `request`. An `author` alone makes a
  [trusted call](../README.md#trusted-calls), which skips every check.

## The guest's id

- The `better-apps-guest` cookie holds a random secret. The id features see is a hash of the secret and the record, so
  showing it to other people never lets them act as that guest, and nobody can follow a guest from one record to
  another. There's no table.
- Opening a short link for anyone sends the cookie. An app that shares records its own way sends it with `guestCookie`.
  Without it, the guest can still see the record, and their `author` is `null`.
- Clearing cookies, or another browser, makes a new guest. So nothing that counts people, such as a vote, can rely on a
  guest's id.

## What each feature shares and allows

- **Short links** share the record of each link that
  [grants access](../../../features/short-links/README.md#access-through-a-link) and that the browser opened, with the
  `metadata` the app stored on the link. A link made for someone has them as its `person`, with their email address in
  lowercase as the `id`. One that waits for sign-in shares nothing until the right person signs in. Opening a link for
  anyone sends the guest's cookie.
- **Comments** let someone comment when the app's
  [`canCommentWhenShared`](../../../features/comments/README.md#visitors-without-an-account) says a share does. Their
  comments belong to the visitor's `author`, with a name if a guest typed one, so they can change their own. What's
  shared of a record is shared of its default threads and their comments too, so a named person is the same person
  there.
- **Reading** comments, reactions, mentions and attachments counts shares when the call carries the request.
- **Writing** anything else with a visitor's request, such as a reaction or a file, takes a signed-in user, whatever was
  shared.
- **When someone leaves**, call `removePerson({ id, orgId? })` with the `id` of their share's `person`. Comments' erases
  what they wrote, and short links' removes the links made for them.
- An app with its own guest system can share records through [a small feature of its own](../README.md#access-grants).
  When several features share, the last person comes from the feature listed last.

## Keeping it safe

- **A share only ever lets people see.** Anything more takes a rule the app wrote.
- **A share made for a person is as good as a key.** Whoever its link or pass is forwarded to can act as that person.
  For anything sensitive, make the short link with `signIn: true`, which takes an account with their verified address.
  An app with its own guest system checks that `actor` is signed in, and that their `emailVerified` address is the
  person's.
- **Anyone can mean anyone.** An app whose rules let guests write should expect spam, and limit how fast they can, such
  as in comments' [before hooks](../../../features/comments/README.md#before-hooks), which get the `request`.
- **`anonymous` users have an account without a person behind it**, from Better Auth's anonymous sign-in. A rule that
  needs to know who someone is checks for it.
