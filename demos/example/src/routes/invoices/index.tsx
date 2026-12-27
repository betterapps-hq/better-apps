import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  InputGroup,
  InputGroupAddon,
  InputGroupInput
} from "@buildkitgg/shadcn"
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import { ArrowDownWideNarrowIcon, CheckIcon, FileTextIcon, SearchIcon, SearchXIcon } from "lucide-react"
import { startTransition, useOptimistic } from "react"
import { loadApprovals } from "../../approvals.functions"
import { loadCommentCounts } from "../../comments.functions"
import { sampleOrgIds } from "../../db/seed-organizations"
import { plural } from "../../format"
import {
  InvoiceGroups,
  invoiceOrders,
  invoiceViews,
  Owed,
  viewOf,
  type InvoiceOrder,
  type InvoiceView
} from "../../invoice-list"
import { listInvoices, type ListedInvoice } from "../../invoices.functions"
import { requireOrganization } from "../../require-organization"
import { toSignIn } from "../../sign-in-redirect"
import { useSwitchOrganization } from "../../use-switch-organization"
import { useViewer } from "../../viewer"

export interface InvoiceSearch {
  q?: string | undefined
  /** Which half of the list shows: open invoices unless it says paid. */
  view?: "paid" | undefined
  /** How each group is ordered: by date unless it says otherwise. */
  order?: Exclude<InvoiceOrder, "date"> | undefined
}

export const Route = createFileRoute("/invoices/")({
  validateSearch: (search: Record<string, unknown>): InvoiceSearch => ({
    q: typeof search.q === "string" && search.q !== "" ? search.q : undefined,
    view: search.view === "paid" ? "paid" : undefined,
    order: search.order === "amount" || search.order === "customer" ? search.order : undefined
  }),
  loader: async ({ context, parentMatchPromise, location }) => {
    await requireOrganization({ parentMatchPromise, location })
    const invoices = await listInvoices()
    if (!invoices) {
      throw toSignIn(location)
    }
    const idsOf = (some: ListedInvoice[]) => some.map((invoice) => invoice.id)
    // Counts the open threads and reads the approvals for the server render. If that fails, the page loads them itself.
    const [counts, approvals] = await Promise.all([
      loadCommentCounts({ data: { invoiceIds: idsOf(invoices) } }).catch(() => null),
      loadApprovals({ data: { draftIds: idsOf(invoices.filter(({ status }) => status === "draft")) } }).catch(
        () => null
      )
    ])
    if (counts) {
      context.comments.hydrate(counts)
    }
    if (approvals) {
      context.workflows.hydrate(approvals)
    }
    return invoices
  },
  head: () => ({ meta: [{ title: "Invoices – Better Invoices" }] }),
  component: InvoicesPage
})

/** Whether an invoice matches what someone typed: its number, its customer or the customer's email. */
function matches(invoice: ListedInvoice, query: string) {
  const text = query.trim().toLowerCase()
  return [invoice.number, invoice.customer, invoice.customerEmail].some((value) => value.toLowerCase().includes(text))
}

const viewLabels: Record<InvoiceView, string> = { open: "Open", paid: "Paid" }

const isSample = (id: string) => Object.values<string>(sampleOrgIds).includes(id)

function InvoicesPage() {
  return Route.useLoaderData().length > 0 ? <Invoices /> : <NoInvoices />
}

/**
 * The list of an organization without any invoices, such as one that was just made, with a way to a
 * sample one that has some.
 */
function NoInvoices() {
  const viewer = useViewer()
  const { isSwitching, switchTo } = useSwitchOrganization()
  const sample = viewer?.organizations.find(({ id }) => isSample(id) && id !== viewer.organization?.id)
  return (
    <div className="invoice-list">
      <div className="list-head">
        <h1>Invoices</h1>
      </div>
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FileTextIcon />
          </EmptyMedia>
          <EmptyTitle>No invoices yet</EmptyTitle>
          <EmptyDescription>
            This example can’t create invoices. To see some,{" "}
            {sample ? "switch to a sample organization." : "sign in as one of the sample people."}
          </EmptyDescription>
        </EmptyHeader>
        {sample && (
          <EmptyContent>
            <Button aria-disabled={isSwitching} onClick={() => void switchTo(sample.id)}>
              Switch to {sample.name}
            </Button>
          </EmptyContent>
        )}
      </Empty>
    </div>
  )
}

function Invoices() {
  const invoices = Route.useLoaderData()
  // They live in the address, so a list can be shared as it is and survives a reload.
  const { q = "", view = "open", order = "date" } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const setSearch = async (next: InvoiceSearch) =>
    navigate({ search: (previous) => ({ ...previous, ...next }), replace: true })
  // The address changes a moment after each key, so the field shows what's typed until it has.
  const [typed, setTyped] = useOptimistic(q)
  const search = (text: string) =>
    startTransition(async () => {
      setTyped(text)
      await setSearch({ q: text || undefined })
    })

  const found = invoices.filter((invoice) => matches(invoice, q))
  const inView = Map.groupBy(found, viewOf)
  const shown = inView.get(view) ?? []
  return (
    <div className="invoice-list">
      <div className="list-head">
        <h1>Invoices</h1>
        <InputGroup className="search">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Search invoices"
            placeholder="Search invoices"
            value={typed}
            onChange={(event) => search(event.target.value)}
          />
        </InputGroup>
        <OrderMenu
          order={order}
          onPick={(picked) => void setSearch({ order: picked === "date" ? undefined : picked })}
        />
      </div>
      <nav className="list-views" aria-label="Open or paid">
        {invoiceViews.map((each) => (
          <Link
            key={each}
            from={Route.fullPath}
            search={(previous) => ({ ...previous, view: each === "paid" ? each : undefined })}
            // Marks the one that shows. The other differs only in what it asks for.
            activeOptions={{ exact: true, includeSearch: true }}
          >
            {viewLabels[each]} <span>{inView.get(each)?.length ?? 0}</span>
          </Link>
        ))}
      </nav>
      <Owed invoices={invoices} />
      <div className="list-groups">
        <output className="visually-hidden">{plural(shown.length, "invoice shown", "invoices shown")}</output>
        {shown.length > 0 ? (
          <InvoiceGroups invoices={shown} order={order} />
        ) : (
          <NothingToShow
            view={view}
            isSearch={q !== ""}
            elsewhere={found.length}
            onLookElsewhere={() => void setSearch({ view: view === "paid" ? undefined : "paid" })}
            onClear={() => search("")}
          />
        )}
      </div>
    </div>
  )
}

interface OrderMenuProps {
  order: InvoiceOrder
  onPick(order: InvoiceOrder): void
}

/** Puts the invoices in each group in another order. */
function OrderMenu({ order, onPick }: OrderMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="outline" className="order" aria-label={`Sort by: ${invoiceOrders[order]}`} />}
      >
        <ArrowDownWideNarrowIcon />
        <span>{invoiceOrders[order]}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" style={{ width: "auto" }}>
        <DropdownMenuRadioGroup value={order} onValueChange={(picked: InvoiceOrder) => onPick(picked)}>
          <DropdownMenuRadioItem value="date" closeOnClick>
            Date
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="amount" closeOnClick>
            Amount, largest first
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="customer" closeOnClick>
            Customer, A to Z
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

interface NothingToShowProps {
  view: InvoiceView
  isSearch: boolean
  /** How many invoices in the other half match the search. */
  elsewhere: number
  onLookElsewhere(): void
  onClear(): void
}

/** Why there's nothing in this half of the list, with a way to what there is. */
function NothingToShow({ view, isSearch, elsewhere, onLookElsewhere, onClear }: NothingToShowProps) {
  const other = view === "open" ? "paid" : "open"
  if (!isSearch) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <CheckIcon />
          </EmptyMedia>
          <EmptyTitle>{view === "open" ? "All caught up" : "Nothing paid yet"}</EmptyTitle>
          <EmptyDescription>
            {view === "open" ? "Every invoice is paid." : "Invoices move here once you record their payment."}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchXIcon />
        </EmptyMedia>
        <EmptyTitle>No {view} invoices match</EmptyTitle>
        <EmptyDescription>Search by customer, email or invoice number.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        {elsewhere > 0 ? (
          <Button variant="outline" onClick={onLookElsewhere}>
            Show {plural(elsewhere, `${other} invoice`, `${other} invoices`)}
          </Button>
        ) : (
          <Button variant="outline" onClick={onClear}>
            Clear search
          </Button>
        )}
      </EmptyContent>
    </Empty>
  )
}
