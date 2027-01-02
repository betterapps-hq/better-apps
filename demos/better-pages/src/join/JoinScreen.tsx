import { Button, FieldError } from "@buildkitgg/shadcn"
import { useForm } from "@tanstack/react-form"
import { Link, useLocation } from "@tanstack/react-router"
import { useMemo, useState } from "react"
import { ButtonLink } from "../components/ButtonLink"
import { hosted } from "../hosting"
import { Faces } from "../people/Faces"
import { InkContext } from "../people/InkContext"
import { inkAt } from "../people/inks"
import { listNames } from "../people/listNames"
import { firstNameOf } from "../people/person"
import { authRequest } from "../session/authRequest"
import { EntryForm } from "../session/EntryForm"
import { EntryFrame } from "../session/EntryFrame"
import { failureOf } from "../session/failureOf"
import { NameField } from "../session/NameField"
import { SubmitButton } from "../session/SubmitButton"
import { useSubmit } from "../session/useSubmit"
import type { InvitedRole } from "../spaces/roles"
import { joinSpace, openSpace, type JoinDetails } from "../spaces/spaces.functions"
import { LiveSheet } from "./LiveSheet"

const promises: Readonly<Record<InvitedRole, string>> = {
  writer: "You can write as soon as you’re in.",
  commenter: "You can comment as soon as you’re in.",
  viewer: "You can read every page as soon as you’re in."
}

interface JoinScreenProps {
  details: JoinDetails
}

/** What a visitor sees behind an invite link: the page as it's being written, and a way in. */
export function JoinScreen({ details }: JoinScreenProps) {
  const { space, role, owner, people, isAnyoneHere, page, isMember, isUpgrade } = details
  const inks = useMemo(() => new Map(people.map(({ id, place }) => [id, inkAt(place)])), [people])
  const promise = role ? promises[role] : ""
  const welcome = isUpgrade
    ? `This link lets you ${role === "writer" ? "write" : "comment"} too.`
    : "Its pages are open to you."
  const about = owner ? `${firstNameOf({ name: owner })} started this space. ${promise}` : promise
  const faces = people.map(({ id, name }) => ({ userId: id, name }))
  return (
    <InkContext value={inks}>
      <EntryFrame
        title={isMember ? `You’re in ${space.name}` : `Join ${space.name}`}
        about={isMember ? welcome : about}
        sheet={page && <LiveSheet space={space} page={page} />}
      >
        <JoinForm {...details} />
        {people.length > 0 && (
          <section className="join-people" aria-labelledby="join-people">
            <h2 id="join-people" className="ruled">
              {isAnyoneHere ? "Already in there" : "Who’s in it"}
            </h2>
            <div>
              <Faces people={faces} label={isAnyoneHere ? "Already in there" : "Who’s in it"} />
              <span aria-hidden="true">{listNames(faces, 4)}</span>
            </div>
          </section>
        )}
      </EntryFrame>
    </InkContext>
  )
}

type JoinFormProps = Pick<JoinDetails, "space" | "guests" | "isMember" | "isUpgrade" | "signedInAs" | "guestName">

/** Opens the space, with a full load so nothing loaded for a visitor stays in the browser. */
const enter = () => window.location.assign("/")

/** The shortest way in for this visitor: one press with an account, or a name without one. */
function JoinForm({ space, guests, isMember, isUpgrade, signedInAs, guestName }: JoinFormProps) {
  const { href } = useLocation()
  const { error, isBusy, submit } = useSubmit()
  const spaceId = space.id

  if (isMember) {
    const open = async () => {
      if (isUpgrade) {
        return joinSpace({ data: { spaceId } })
      }
      return (await openSpace({ data: { spaceId } })) ? null : "You’re not in this space anymore."
    }
    return (
      <div className="entry-actions">
        {error && <FieldError role="alert">{error}</FieldError>}
        <Button size="lg" aria-disabled={isBusy} onClick={() => void submit(open, enter)}>
          Go to the space
        </Button>
      </div>
    )
  }
  if (signedInAs) {
    return (
      <div className="entry-actions">
        {error && <FieldError role="alert">{error}</FieldError>}
        <Button
          size="lg"
          aria-disabled={isBusy}
          onClick={() => void submit(async () => joinSpace({ data: { spaceId } }), enter)}
        >
          Join as {signedInAs}
        </Button>
      </div>
    )
  }
  if (!guests) {
    return (
      <div className="entry-actions">
        <ButtonLink size="lg" to="/sign-in" search={{ redirect: href }}>
          Sign in to join
        </ButtonLink>
        {!hosted && (
          <p className="entry-switch">
            New here?{" "}
            <Link to="/sign-up" search={{ redirect: href }} className="text-link">
              Create an account
            </Link>
          </p>
        )}
      </div>
    )
  }
  return <GuestForm spaceId={spaceId} guestName={guestName} />
}

interface GuestFormProps {
  spaceId: string
  /** The name of someone who came in as a guest before. */
  guestName: string | null
}

/** Lets someone in with only a name. */
function GuestForm({ spaceId, guestName }: GuestFormProps) {
  const { href } = useLocation()
  // A guest stays signed in, also after leaving the space, and can only sign in as one once.
  const [isGuest, setGuest] = useState(guestName !== null)
  const form = useForm({
    defaultValues: { name: guestName ?? "" },
    validators: {
      onSubmitAsync: ({ value }) =>
        failureOf(async () => {
          const failure = isGuest ? null : await authRequest("sign-in/anonymous")
          if (failure) {
            return failure
          }
          setGuest(true)
          return joinSpace({ data: { spaceId, name: value.name } })
        })
    },
    onSubmit: enter
  })
  return (
    <EntryForm form={form}>
      <NameField form={form} />
      <SubmitButton form={form} busy="Joining…">
        Join as a guest
      </SubmitButton>
      <p className="entry-switch">
        Have an account?{" "}
        <Link to="/sign-in" search={{ redirect: href }} className="text-link">
          Sign in
        </Link>
      </p>
    </EntryForm>
  )
}
