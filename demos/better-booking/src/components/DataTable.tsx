/* oxlint-disable jsx-a11y/prefer-tag-over-role -- Some browsers forget the tags' own roles once CSS lays them out. */
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@buildkitgg/shadcn"
import type { ReactNode } from "react"

export interface Column {
  title: string
  /** Its share of the table, next to the other columns' widths. The last column is never narrower than what's in it. */
  width: number
  align?: "end"
  /** For columns of buttons, whose title only assistive technology needs. */
  isTitleHidden?: boolean
}

export interface Row {
  id: string
  cells: readonly ReactNode[]
  isSelected?: boolean
}

interface DataTableProps {
  /** What the table lists, for assistive technology. */
  label: string
  columns: readonly Column[]
  rows: readonly Row[]
  /** In pixels. */
  rowHeight?: number
  /** What shows in place of rows when there are none. */
  empty?: string
}

/**
 * A table in a frame, whose rows become cards where a page has little room, such as on a phone. Its roles are spelled
 * out because of how it's laid out there.
 */
export function DataTable({ label, columns, rows, rowHeight = 52, empty }: DataTableProps) {
  if (!rows.length) {
    return (
      <div className="data-table">
        <p className="table-note">{empty ?? "Nothing here yet."}</p>
      </div>
    )
  }
  const total = columns.reduce((sum, { width }) => sum + width, 0)
  return (
    <div className="data-table" style={{ "--row-height": `${rowHeight}px` }}>
      <Table role="table" aria-label={label}>
        <TableHeader role="rowgroup">
          <TableRow role="row">
            {columns.map(({ title, width, align, isTitleHidden }) => (
              <TableHead
                key={title}
                role="columnheader"
                scope="col"
                data-align={align}
                style={{ width: `${(100 * width) / total}%` }}
              >
                {isTitleHidden ? <span className="visually-hidden">{title}</span> : title}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody role="rowgroup">
          {rows.map((row) => (
            <TableRow key={row.id} role="row" data-selected={row.isSelected || undefined}>
              {row.cells.map((cell, index) => (
                <TableCell key={columns[index]!.title} role="cell" data-align={columns[index]!.align}>
                  {cell}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
