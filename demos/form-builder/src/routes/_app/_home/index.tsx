import { buttonVariants, InputGroup, InputGroupAddon, InputGroupInput } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { PlusIcon, SearchIcon } from "lucide-react"
import { useState } from "react"
import { troublesOf } from "../../../copies/troubleWords"
import { FirstVisit } from "../../../home/FirstVisit"
import { FormRow } from "../../../home/FormRow"
import { getHome } from "../../../home/home.functions"
import { LatestAnswers } from "../../../home/LatestAnswers"
import { useFreshData } from "../../../lib/useFreshData"

export const Route = createFileRoute("/_app/_home/")({
  loader: () => getHome(),
  head: () => ({ meta: [{ title: "Forms | Better Forms" }] }),
  component: Home
})

/** How many forms it takes before searching them helps. */
const worthSearching = 4

function Home() {
  const { pulse, forms, latest, troubles } = Route.useLoaderData()
  const [search, setSearch] = useState("")
  useFreshData(pulse)

  if (forms.length === 0) {
    return <FirstVisit />
  }
  const wanted = search.trim().toLowerCase()
  const found = forms.filter(({ name }) => name.toLowerCase().includes(wanted))
  return (
    <div className="sides">
      <main id="main" className="side-work" tabIndex={-1}>
        <div className="page-heading">
          <h1 className="page-title">Forms</h1>
          <div className="row home-actions">
            {forms.length >= worthSearching && (
              <InputGroup className="home-search">
                <InputGroupAddon>
                  <SearchIcon />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  aria-label="Search forms"
                  placeholder="Search forms"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </InputGroup>
            )}
            <Link to="/new" className={buttonVariants()}>
              <PlusIcon />
              New form
            </Link>
          </div>
        </div>
        {found.length > 0 ? (
          <ul className="form-rows">
            {found.map((form) => (
              <FormRow key={form.id} form={form} troubles={troublesOf(troubles, form.id)} />
            ))}
          </ul>
        ) : (
          <output className="muted">No form is called “{search.trim()}”.</output>
        )}
      </main>
      {latest.length > 0 && (
        <div className="side-stage">
          <LatestAnswers latest={latest} forms={forms} />
        </div>
      )}
    </div>
  )
}
