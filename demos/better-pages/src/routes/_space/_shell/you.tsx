import { Button } from "@buildkitgg/shadcn"
import { createFileRoute } from "@tanstack/react-router"
import { LogOutIcon, UserPlusIcon } from "lucide-react"
import { ButtonLink } from "../../../components/ButtonLink"
import { ThemeSwitch } from "../../../components/ThemeSwitch"
import { hosted } from "../../../hosting"
import { Face } from "../../../people/Face"
import { signOut } from "../../../shell/signOut"
import { SpaceMenu } from "../../../shell/SpaceMenu"
import { useSpace } from "../../../spaces/useSpace"

export const Route = createFileRoute("/_space/_shell/you")({
  head: () => ({ meta: [{ title: "You | Better Pages" }] }),
  component: YouScreen
})

/** What the sidebar's menus hold, for phones. */
function YouScreen() {
  const { viewer } = useSpace()
  return (
    <div className="screen you-screen">
      <header className="screen-header">
        <Face person={{ userId: viewer.id, name: viewer.name }} size="lg" />
        <div className="two-lines">
          <h1>{viewer.name}</h1>
          <span>{viewer.email ?? "Guest"}</span>
        </div>
      </header>
      <section className="card">
        <h2>Space</h2>
        <SpaceMenu />
      </section>
      <section className="card">
        <h2>Appearance</h2>
        <ThemeSwitch />
      </section>
      {!hosted && viewer.email === null && (
        <ButtonLink size="lg" to="/sign-up">
          <UserPlusIcon />
          Create an account
        </ButtonLink>
      )}
      <Button variant="outline" size="lg" onClick={() => void signOut()}>
        <LogOutIcon />
        Sign out
      </Button>
    </div>
  )
}
