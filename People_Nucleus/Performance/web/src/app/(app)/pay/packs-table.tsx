"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { formatDateTime, formatMoney, formatPercent } from "@/lib/format";
import { crBandLabel } from "@/lib/salary-review";
import {
  COMMITTEE_NOTES,
  FLAG_LABELS,
  GROUP_STATUS_LABELS,
  dimensionLabel,
  packTitle,
  packsHref,
  statusesText,
  type PackCell,
  type PackCompGroup,
  type PackCompPerson,
  type PackFairnessItem,
  type PackOption,
  type PackShare,
  type PackSummary,
} from "@/lib/packs";

const LINK =
  "focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3";

/**
 * The committee packs' tables (plan R3-5C). Every count, percentage and
 * amount is the pack's stored figure, as the API sends it: nothing here adds,
 * rounds or works out a number (CLAUDE.md section 3).
 */

function money(minor: number | null | undefined, currency: string) {
  return minor === null || minor === undefined ? (
    ""
  ) : (
    <span className="whitespace-nowrap tabular-nums">
      {formatMoney(minor, currency)}
    </span>
  );
}

function count(value: number | null | undefined) {
  return <span className="tabular-nums">{value ?? ""}</span>;
}

function percent(value: string | null | undefined) {
  return <span className="tabular-nums">{formatPercent(value)}</span>;
}

// ---- the packs ---------------------------------------------------------------

/** The year's packs this person reads; a row opens the pack. */
export function PacksTable({
  rows,
  year,
  selected,
}: {
  rows: PackSummary[];
  year: number;
  selected?: string;
}) {
  const router = useRouter();
  return (
    <DataTable
      columns={PACK_COLUMNS}
      data={rows}
      caption="The year's committee packs"
      emptyMessage="No pack yet."
      getRowId={(row) => row.id}
      chips={
        new Set(rows.map((r) => r.committee)).size > 1
          ? { label: "Committee", value: (row) => row.committee_words }
          : undefined
      }
      onRowClick={(row) =>
        router.push(packsHref(year, row.id), { scroll: false })
      }
      selectedRowId={selected}
    />
  );
}

const PACK_COLUMNS: DataTableColumn<PackSummary>[] = [
  {
    id: "pack",
    accessorFn: (row) => packTitle(row),
    header: "Pack",
    cell: ({ row }) => (
      <span className="flex min-w-0 flex-col">
        <Link
          href={packsHref(row.original.plan_year, row.original.id)}
          onClick={(event) => event.stopPropagation()}
          className={LINK}
          scroll={false}
        >
          {packTitle(row.original)}
        </Link>
        <span className="text-muted-foreground text-xs">
          {COMMITTEE_NOTES[row.original.committee]}
        </span>
      </span>
    ),
  },
  {
    id: "purpose",
    accessorFn: (row) => row.purpose,
    header: "What it is for",
    meta: { hideOnPhone: true },
    cell: ({ getValue }) => (
      <span
        className="line-clamp-2 max-w-96 [overflow-wrap:anywhere] whitespace-normal"
        dir="auto"
      >
        {getValue<string>()}
      </span>
    ),
  },
  {
    id: "made",
    accessorFn: (row) => row.made_at,
    header: "Made",
    cell: ({ row }) => (
      <span className="flex min-w-0 flex-col">
        <span className="break-words" dir="auto">
          {row.original.made_by.display_name}
        </span>
        <span className="text-muted-foreground text-xs whitespace-nowrap tabular-nums">
          {formatDateTime(row.original.made_at)}
        </span>
      </span>
    ),
  },
  {
    id: "sections",
    accessorFn: (row) => statusesText(row.statuses),
    header: "Sections",
    meta: { hideOnPhone: true },
    cell: ({ getValue }) => (
      <span className="text-muted-foreground block max-w-72 text-sm whitespace-normal">
        {getValue<string>()}
      </span>
    ),
  },
];

// ---- bonus pool ----------------------------------------------------------------

export type PoolRow = {
  currency: string;
  people: number;
  without_target: number;
  pool_at_target_minor: number;
  jw_score_percent: string | null;
  funded_minor: number | null;
  used_minor: number;
  remaining_minor: number | null;
};

const POOL_COLUMNS: DataTableColumn<PoolRow>[] = [
  { id: "currency", accessorFn: (r) => r.currency, header: "Currency" },
  {
    id: "people",
    accessorFn: (r) => r.people,
    header: "People with a target",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ row }) => count(row.original.people),
  },
  {
    id: "at_target",
    accessorFn: (r) => r.pool_at_target_minor,
    header: "Pool at target",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ row }) =>
      money(row.original.pool_at_target_minor, row.original.currency),
  },
  {
    id: "score",
    accessorFn: (r) => r.jw_score_percent ?? "",
    header: "JazzWorld score",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ row }) => percent(row.original.jw_score_percent),
  },
  {
    id: "funded",
    accessorFn: (r) => r.funded_minor ?? 0,
    header: "Funded pool",
    meta: { numeric: true },
    cell: ({ row }) => money(row.original.funded_minor, row.original.currency),
  },
  {
    id: "used",
    accessorFn: (r) => r.used_minor,
    header: "Used",
    meta: { numeric: true },
    cell: ({ row }) => money(row.original.used_minor, row.original.currency),
  },
  {
    id: "remaining",
    accessorFn: (r) => r.remaining_minor ?? 0,
    header: "Remaining",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ row }) =>
      money(row.original.remaining_minor, row.original.currency),
  },
];

export function PoolTable({ rows }: { rows: PoolRow[] }) {
  return (
    <DataTable
      columns={POOL_COLUMNS}
      data={rows}
      caption="The bonus pool per currency"
      emptyMessage="No pool."
      getRowId={(row) => row.currency}
    />
  );
}

export type PaidRow = {
  currency: string;
  people: number;
  payout_minor: number;
};

const PAID_COLUMNS: DataTableColumn<PaidRow>[] = [
  { id: "currency", accessorFn: (r) => r.currency, header: "Currency" },
  {
    id: "people",
    accessorFn: (r) => r.people,
    header: "People",
    meta: { numeric: true },
    cell: ({ row }) => count(row.original.people),
  },
  {
    id: "total",
    accessorFn: (r) => r.payout_minor,
    header: "Bonus total",
    meta: { numeric: true },
    cell: ({ row }) => money(row.original.payout_minor, row.original.currency),
  },
];

export function PaidTable({
  rows,
  caption,
}: {
  rows: PaidRow[];
  caption: string;
}) {
  return (
    <DataTable
      columns={PAID_COLUMNS}
      data={rows}
      caption={caption}
      emptyMessage="Nothing paid."
      getRowId={(row) => row.currency}
    />
  );
}

// ---- rating distribution ----------------------------------------------------------

export type ShareRow = PackShare & { id: string; group: string };

const SHARE_COLUMNS: DataTableColumn<ShareRow>[] = [
  {
    id: "group",
    accessorFn: (r) => r.group,
    header: "Group",
    cell: ({ getValue }) => (
      <span className="break-words" dir="auto">
        {getValue<string>()}
      </span>
    ),
  },
  {
    id: "code",
    accessorFn: (r) => r.code,
    header: "Rating",
    cell: ({ getValue }) => (
      <span className="font-medium">{getValue<string>()}</span>
    ),
  },
  {
    id: "count",
    accessorFn: (r) => r.count,
    header: "People",
    meta: { numeric: true },
    cell: ({ row }) => count(row.original.count),
  },
  {
    id: "percent",
    accessorFn: (r) => r.percent ?? "",
    header: "Share",
    meta: { numeric: true },
    cell: ({ row }) => percent(row.original.percent),
  },
  {
    id: "target",
    accessorFn: (r) => r.target ?? "",
    header: "Curve",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ row }) => percent(row.original.target),
  },
  {
    id: "flag",
    accessorFn: (r) => (r.flag ? FLAG_LABELS[r.flag] : "Not measured"),
    header: "Against the curve",
    meta: { hideOnPhone: true },
    cell: ({ getValue }) => (
      <span className="text-sm">{getValue<string>()}</span>
    ),
  },
];

export function SharesTable({ rows }: { rows: ShareRow[] }) {
  return (
    <DataTable
      columns={SHARE_COLUMNS}
      data={rows}
      caption="Ratings against the agreed curve, overall and by unit"
      emptyMessage="Nobody rated."
      getRowId={(row) => row.id}
      chips={
        new Set(rows.map((r) => r.group)).size > 1
          ? { label: "Group", value: (row) => row.group }
          : undefined
      }
    />
  );
}

export type EltRatingRow = {
  person_ref: string;
  name: string;
  unit_name: string | null;
  code: string;
};

const ELT_RATING_COLUMNS: DataTableColumn<EltRatingRow>[] = [
  {
    id: "name",
    accessorFn: (r) => r.name,
    header: "Name",
    cell: ({ getValue }) => (
      <span className="font-medium break-words" dir="auto">
        {getValue<string>()}
      </span>
    ),
  },
  {
    id: "unit",
    accessorFn: (r) => r.unit_name ?? "",
    header: "Unit",
    meta: { hideOnPhone: true },
    cell: ({ getValue }) => (
      <span className="break-words" dir="auto">
        {getValue<string>()}
      </span>
    ),
  },
  { id: "code", accessorFn: (r) => r.code, header: "Rating" },
];

export function EltRatingsTable({ rows }: { rows: EltRatingRow[] }) {
  return (
    <DataTable
      columns={ELT_RATING_COLUMNS}
      data={rows}
      caption="ELT members' ratings"
      emptyMessage="No ELT member rated."
      getRowId={(row) => row.person_ref}
    />
  );
}

// ---- merit matrix ----------------------------------------------------------------

export type CellRow = PackCell & { id: string; currency: string };

const CELL_COLUMNS: DataTableColumn<CellRow>[] = [
  { id: "band", accessorFn: (r) => r.grade_band, header: "Grade band" },
  { id: "rating", accessorFn: (r) => r.rating, header: "Rating" },
  {
    id: "cr",
    accessorFn: (r) => r.cr_band,
    header: "CR band",
    cell: ({ getValue }) => crBandLabel(getValue<string>()),
  },
  {
    id: "percent",
    accessorFn: (r) => r.percent ?? "",
    header: "Increase",
    meta: { numeric: true },
    cell: ({ row }) =>
      row.original.zero ? (
        <span className="text-sm">No increase</span>
      ) : (
        percent(row.original.percent)
      ),
  },
  {
    id: "people",
    accessorFn: (r) => r.people,
    header: "People",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ row }) => count(row.original.people),
  },
  {
    id: "cost",
    accessorFn: (r) => r.cost_minor,
    header: "Cost",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ row }) => money(row.original.cost_minor, row.original.currency),
  },
];

export function CellsTable({
  rows,
  caption,
}: {
  rows: CellRow[];
  caption: string;
}) {
  return (
    <DataTable
      columns={CELL_COLUMNS}
      data={rows}
      caption={caption}
      emptyMessage="No cells."
      getRowId={(row) => row.id}
      chips={
        new Set(rows.map((r) => r.grade_band)).size > 1
          ? { label: "Grade band", value: (row) => row.grade_band }
          : undefined
      }
    />
  );
}

export type OptionRow = PackOption & { currency: string };

const OPTION_COLUMNS: DataTableColumn<OptionRow>[] = [
  { id: "option", accessorFn: (r) => r.option, header: "Option" },
  {
    id: "spend",
    accessorFn: (r) => r.spend_minor,
    header: "Spend",
    meta: { numeric: true },
    cell: ({ row }) => money(row.original.spend_minor, row.original.currency),
  },
  {
    id: "people",
    accessorFn: (r) => r.people,
    header: "People",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ row }) => count(row.original.people),
  },
  {
    id: "lifted",
    accessorFn: (r) => r.lifted_by_floor,
    header: "Lifted to a minimum",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ row }) => count(row.original.lifted_by_floor),
  },
  {
    id: "within",
    accessorFn: (r) => (r.within_tolerance ? "Yes" : "No"),
    header: "Within 0.1%",
  },
];

export function OptionsTable({
  rows,
  caption,
}: {
  rows: OptionRow[];
  caption: string;
}) {
  return (
    <DataTable
      columns={OPTION_COLUMNS}
      data={rows}
      caption={caption}
      emptyMessage="No options."
      getRowId={(row) => row.option}
    />
  );
}

// ---- fairness test ----------------------------------------------------------------

export type FairnessRow = {
  id: string;
  dimension: string;
  label: string;
  people: number;
  top: number | null;
  rate: string | null;
  ratio: string | null;
  result: string;
};

/** A report's groups, then each dimension's people not recorded. */
export function fairnessRows(
  report: NonNullable<PackFairnessItem["report"]>,
): FairnessRow[] {
  return report.dimensions.flatMap((d) => [
    ...d.groups.map((g) => ({
      id: `${d.dimension}:${g.label}`,
      dimension: dimensionLabel(d.dimension),
      label: g.label,
      people: g.people,
      top: g.top,
      rate: g.rate,
      ratio: g.ratio,
      result: GROUP_STATUS_LABELS[g.status],
    })),
    ...(d.not_recorded
      ? [
          {
            id: `${d.dimension}:not-recorded`,
            dimension: dimensionLabel(d.dimension),
            label: "Not recorded",
            people: d.not_recorded,
            top: null,
            rate: null,
            ratio: null,
            result: "Not compared",
          },
        ]
      : []),
  ]);
}

function fairnessColumns(top: string): DataTableColumn<FairnessRow>[] {
  return [
    { id: "dimension", accessorFn: (r) => r.dimension, header: "Dimension" },
    {
      id: "label",
      accessorFn: (r) => r.label,
      header: "Group",
      cell: ({ getValue }) => (
        <span className="break-words" dir="auto">
          {getValue<string>()}
        </span>
      ),
    },
    {
      id: "people",
      accessorFn: (r) => r.people,
      header: "People",
      meta: { numeric: true },
      cell: ({ row }) => count(row.original.people),
    },
    {
      id: "top",
      accessorFn: (r) => r.top ?? 0,
      header: top,
      meta: { numeric: true, hideOnPhone: true },
      cell: ({ row }) => count(row.original.top),
    },
    {
      id: "rate",
      accessorFn: (r) => r.rate ?? "",
      header: "Rate",
      meta: { numeric: true, hideOnPhone: true },
      cell: ({ row }) => percent(row.original.rate),
    },
    {
      id: "ratio",
      accessorFn: (r) => r.ratio ?? "",
      header: "Ratio",
      meta: { numeric: true, hideOnPhone: true },
      cell: ({ row }) => percent(row.original.ratio),
    },
    { id: "result", accessorFn: (r) => r.result, header: "Result" },
  ];
}

const RATING_FAIRNESS_COLUMNS = fairnessColumns("EE");
const INCREMENT_FAIRNESS_COLUMNS = fairnessColumns("At or above the median");

export function FairnessTable({
  rows,
  kind,
}: {
  rows: FairnessRow[];
  kind: PackFairnessItem["kind"];
}) {
  return (
    <DataTable
      columns={
        kind === "ratings"
          ? RATING_FAIRNESS_COLUMNS
          : INCREMENT_FAIRNESS_COLUMNS
      }
      data={rows}
      caption={
        kind === "ratings"
          ? "The four-fifths test on ratings"
          : "The four-fifths test on increments"
      }
      emptyMessage="No groups."
      getRowId={(row) => row.id}
      chips={
        new Set(rows.map((r) => r.dimension)).size > 1
          ? { label: "Dimension", value: (row) => row.dimension }
          : undefined
      }
    />
  );
}

// ---- total compensation ---------------------------------------------------------

/** `payReview`: whether the year had a pay review when the pack was made. */
export type CompPersonRow = PackCompPerson & {
  currency: string;
  payReview: boolean;
};

const COMP_PERSON_COLUMNS: DataTableColumn<CompPersonRow>[] = [
  {
    id: "name",
    accessorFn: (r) => r.name,
    header: "Name",
    cell: ({ row }) => (
      <span className="flex min-w-0 flex-col">
        <span className="font-medium break-words" dir="auto">
          {row.original.name}
        </span>
        <span className="text-muted-foreground text-xs" dir="auto">
          {row.original.entity_name}
        </span>
      </span>
    ),
  },
  {
    id: "increase",
    accessorFn: (r) => r.increase_percent ?? "",
    header: "Increase",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ row }) =>
      row.original.in_review ? (
        percent(row.original.increase_percent)
      ) : (
        <span className="text-muted-foreground text-sm">
          {row.original.payReview ? "Not in the review" : "No pay review yet"}
        </span>
      ),
  },
  {
    id: "before",
    accessorFn: (r) => r.annual_base_minor,
    header: "Annual base before",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ row }) =>
      money(row.original.annual_base_minor, row.original.currency),
  },
  {
    id: "after",
    accessorFn: (r) => r.new_annual_base_minor,
    header: "Annual base after",
    meta: { numeric: true },
    cell: ({ row }) =>
      money(row.original.new_annual_base_minor, row.original.currency),
  },
  {
    id: "bonus",
    accessorFn: (r) => r.bonus_minor ?? 0,
    header: "Bonus",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ row }) => money(row.original.bonus_minor, row.original.currency),
  },
  {
    id: "total",
    accessorFn: (r) => r.total_minor,
    header: "Total",
    meta: { numeric: true },
    cell: ({ row }) => money(row.original.total_minor, row.original.currency),
  },
  {
    id: "promotion",
    accessorFn: (r) => r.promotion_percent ?? "",
    header: "Promotion",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ row }) => percent(row.original.promotion_percent),
  },
];

export function CompPeopleTable({
  rows,
  caption,
}: {
  rows: CompPersonRow[];
  caption: string;
}) {
  return (
    <DataTable
      columns={COMP_PERSON_COLUMNS}
      data={rows}
      caption={caption}
      emptyMessage="No ELT member."
      getRowId={(row) => row.person_ref}
    />
  );
}

export type CompGroupRow = PackCompGroup & {
  id: string;
  currency: string;
  payReview: boolean;
};

const COMP_GROUP_COLUMNS: DataTableColumn<CompGroupRow>[] = [
  {
    id: "entity",
    accessorFn: (r) => r.entity_name,
    header: "Entity",
    cell: ({ getValue }) => (
      <span className="break-words" dir="auto">
        {getValue<string>()}
      </span>
    ),
  },
  {
    id: "band",
    accessorFn: (r) =>
      r.grade_band ??
      (r.payReview ? "Not in the salary review" : "No pay review yet"),
    header: "Grade band",
  },
  {
    id: "people",
    accessorFn: (r) => r.people,
    header: "People",
    meta: { numeric: true },
    cell: ({ row }) => count(row.original.people),
  },
  {
    id: "before",
    accessorFn: (r) => r.annual_base_minor,
    header: "Annual base before",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ row }) =>
      money(row.original.annual_base_minor, row.original.currency),
  },
  {
    id: "after",
    accessorFn: (r) => r.new_annual_base_minor,
    header: "Annual base after",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ row }) =>
      money(row.original.new_annual_base_minor, row.original.currency),
  },
  {
    id: "bonus",
    accessorFn: (r) => r.bonus_minor,
    header: "Bonus",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ row }) => money(row.original.bonus_minor, row.original.currency),
  },
  {
    id: "total",
    accessorFn: (r) => r.total_minor,
    header: "Total",
    meta: { numeric: true },
    cell: ({ row }) => money(row.original.total_minor, row.original.currency),
  },
];

export function CompGroupsTable({
  rows,
  caption,
}: {
  rows: CompGroupRow[];
  caption: string;
}) {
  return (
    <DataTable
      columns={COMP_GROUP_COLUMNS}
      data={rows}
      caption={caption}
      emptyMessage="Nobody."
      getRowId={(row) => row.id}
    />
  );
}
