"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  useTransition,
} from "react";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import {
  LOW_TO_HIGH,
  REASON_MAX,
  againstText,
  calibrationHref,
  costText,
  groupMeta,
  groupTitle,
  measuredText,
  ratingColour,
  shareText,
  shownShares,
  type CalibrationDistribution,
  type CalibrationRoom as Room,
  type CalibrationRow,
  type RatingCode,
} from "@/lib/calibration";
import { formatDay, formatPercent } from "@/lib/format";
import {
  REASON_CODES,
  REASON_CODE_LABELS,
  peopleText,
  type ReasonCode,
} from "@/lib/ratings";
import { cn } from "@/lib/utils";

import {
  costOfChanges,
  previewCalibration,
  saveCalibration,
  type CostResult,
} from "./calibration-actions";
import { BellCurve } from "./calibration-curve";
import { PANEL } from "./rating-parts";

/**
 * The calibration room (plan R3-2B; Developer BRD UX-05 *; D-A): the group's
 * ratings against the agreed curve, the people of one rating, and changes
 * made together, each with its reason code and comment (A-316). Who is in
 * the group, who may change whom, the distribution and the bonus's cost are
 * the backend's: a change not yet saved is sent for a preview, never counted
 * here. The curve only advises (D2); the CPO's changes are proposals (A-314).
 */

type Staged = {
  row: CalibrationRow;
  code: RatingCode;
  reasonCode: ReasonCode | "";
  reason: string;
};

type RoomState = {
  staged: Record<string, Staged>;
  errors: Record<string, string>;
  move: (row: CalibrationRow, code: RatingCode) => void;
  setReason: (ref: string, reason: string) => void;
  setReasonCode: (ref: string, code: ReasonCode | "") => void;
};

const RoomContext = createContext<RoomState | null>(null);

function useRoom(): RoomState {
  const found = useContext(RoomContext);
  if (!found) throw new Error("Calibration cells need the room.");
  return found;
}

const PREVIEW_WAIT_MS = 250;

export function CalibrationRoom({ room }: { room: Room }) {
  const router = useRouter();
  const [staged, setStaged] = useState<Record<string, Staged>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const [saving, startSaving] = useTransition();
  const [previewed, setPreviewed] = useState<{
    key: string;
    distribution: CalibrationDistribution | null;
    message: string | null;
    cost: CostResult | null;
  } | null>(null);

  const changes = useMemo(() => {
    const found: Record<string, RatingCode> = {};
    for (const [ref, item] of Object.entries(staged)) found[ref] = item.code;
    return found;
  }, [staged]);
  const changesKey = JSON.stringify(
    Object.entries(changes).sort(([a], [b]) => a.localeCompare(b)),
  );
  const count = Object.keys(changes).length;

  useEffect(() => {
    if (count === 0) return;
    let stale = false;
    const wait = setTimeout(async () => {
      const target = {
        year: room.plan_year,
        group: room.group,
        department: room.department,
      };
      const [preview, cost] = await Promise.all([
        previewCalibration(target, changes),
        costOfChanges(
          room.plan_year,
          { unitRef: room.pool_unit_ref, department: room.pool_department },
          changes,
        ),
      ]);
      if (stale) return;
      setPreviewed({
        key: changesKey,
        distribution: preview.ok ? preview.distribution : null,
        message: preview.ok ? null : preview.message,
        cost,
      });
    }, PREVIEW_WAIT_MS);
    return () => {
      stale = true;
      clearTimeout(wait);
    };
    // `changesKey` stands for `changes`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changesKey, room.plan_year, room.group, room.department]);

  const current = previewed?.key === changesKey && count > 0 ? previewed : null;
  const distribution = current?.distribution ?? room.distribution;
  const updating = count > 0 && current === null;

  const state: RoomState = {
    staged,
    errors,
    move(row, code) {
      setSaved(null);
      setStaged((before) => {
        const next = { ...before };
        if (code === row.code) delete next[row.person.person_ref];
        else {
          next[row.person.person_ref] = {
            row,
            code,
            reasonCode: before[row.person.person_ref]?.reasonCode ?? "",
            reason: before[row.person.person_ref]?.reason ?? "",
          };
        }
        return next;
      });
    },
    setReason(ref, reason) {
      setStaged((before) =>
        before[ref] ? { ...before, [ref]: { ...before[ref], reason } } : before,
      );
    },
    setReasonCode(ref, reasonCode) {
      setStaged((before) =>
        before[ref]
          ? { ...before, [ref]: { ...before[ref], reasonCode } }
          : before,
      );
    },
  };

  function save() {
    const missing: Record<string, string> = {};
    for (const [ref, item] of Object.entries(staged)) {
      if (item.reasonCode === "") missing[ref] = "Choose a reason code.";
      else if (item.reason.trim() === "")
        missing[ref] = "Give a comment for this change.";
      else if (item.reason.length > REASON_MAX) {
        missing[ref] = `At most ${REASON_MAX} characters.`;
      }
    }
    setErrors(missing);
    if (Object.keys(missing).length > 0) {
      setSaved({
        ok: false,
        text: "Every change needs a reason code and a comment.",
      });
      return;
    }
    startSaving(async () => {
      const result = await saveCalibration(
        {
          year: room.plan_year,
          group: room.group,
          department: room.department,
        },
        Object.entries(staged).map(([ref, item]) => ({
          person_ref: ref,
          code: item.code,
          reason_code: item.reasonCode as ReasonCode,
          reason: item.reason.trim(),
        })),
      );
      setSaved({ ok: result.ok, text: result.message });
      setErrors(result.errors);
      if (result.ok) {
        setStaged({});
        setPreviewed(null);
      }
    });
  }

  function choose(code: RatingCode | "all" | "none" | null) {
    router.push(
      calibrationHref(room.plan_year, {
        group: room.group,
        department: room.department,
        rating: code,
      }),
      { scroll: false },
    );
  }

  // The people listed: the API's for the rating asked for, then anyone
  // changed here but listed under another rating, so every change and its
  // reason stay in view.
  const listed = room.people.map((r) => r.person.person_ref);
  const rows = [
    ...room.people,
    ...Object.values(staged)
      .map((s) => s.row)
      .filter((r) => !listed.includes(r.person.person_ref)),
  ];

  return (
    <RoomContext.Provider value={state}>
      <div className="flex flex-col gap-6">
        <GroupPicker room={room} pending={count > 0} />
        {distribution && room.curve ? (
          <section
            aria-labelledby="curve-heading"
            className={cn(PANEL, "gap-4")}
          >
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 id="curve-heading" className="title-section" dir="auto">
                {groupTitle(room)}
              </h2>
              <p className="text-muted-foreground text-sm tabular-nums">
                {groupMeta(distribution)}
                {count > 0
                  ? `, ${count === 1 ? "1 change" : `${count} changes`} not saved`
                  : ""}
              </p>
            </div>
            <Tiles
              distribution={distribution}
              selected={room.rating}
              hrefFor={(code) =>
                calibrationHref(room.plan_year, {
                  group: room.group,
                  department: room.department,
                  rating: code,
                })
              }
            />
            <p
              role="status"
              className="text-muted-foreground min-h-5 text-xs"
              data-testid="calibration-preview"
            >
              {updating
                ? "Working out the distribution with your changes…"
                : current?.message
                  ? current.message
                  : count > 0
                    ? "Showing the distribution with your changes, not saved."
                    : ""}
            </p>
            <BellCurve
              shares={shownShares(distribution)}
              selected={
                room.rating && room.rating !== "all" && room.rating !== "none"
                  ? room.rating
                  : null
              }
              onSelect={(code) => choose(code)}
              label={`Ratings of ${groupTitle(room)} against the agreed curve`}
            />
            <p className="text-muted-foreground text-center text-xs">
              Choose a part of the curve to see its people. The dashed lines are
              the agreed curve.
            </p>
            {count > 0 ? <Cost result={current?.cost ?? null} /> : null}
          </section>
        ) : (
          <p className="text-muted-foreground text-sm">
            Plan year {room.plan_year} has no rating scale yet, so there is no
            curve to calibrate against.
          </p>
        )}
        {count > 0 || saved ? (
          <div
            className={cn(PANEL, "flex-row flex-wrap items-center gap-3 py-3")}
            data-testid="calibration-save"
          >
            <p
              role="status"
              className={cn(
                "mr-auto text-sm",
                saved && !saved.ok ? "text-destructive" : "",
              )}
            >
              {saved
                ? saved.text
                : `${count === 1 ? "1 change" : `${count} changes`} not saved. Each needs a reason code and a comment.`}
            </p>
            {count > 0 ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setStaged({});
                    setErrors({});
                    setSaved(null);
                    setPreviewed(null);
                  }}
                  disabled={saving}
                >
                  Undo all
                </Button>
                <Button type="button" onClick={save} disabled={saving}>
                  {saving
                    ? "Saving…"
                    : `Save ${count === 1 ? "1 change" : `${count} changes`}`}
                </Button>
              </>
            ) : null}
          </div>
        ) : null}
        {room.rating || rows.length > 0 ? (
          <People
            room={room}
            rows={rows}
            onClose={() => choose(null)}
            waiting={distribution?.not_proposed ?? 0}
          />
        ) : null}
      </div>
    </RoomContext.Provider>
  );
}

/** The group and department, as the API lists them. */
function GroupPicker({ room, pending }: { room: Room; pending: boolean }) {
  const router = useRouter();
  const id = useId();
  const value = room.department
    ? `${room.group}|${room.department}`
    : room.group;
  if (room.groups.length === 1 && room.groups[0].departments.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        Group
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => {
          const [group, department] = event.target.value.split("|");
          router.push(calibrationHref(room.plan_year, { group, department }), {
            scroll: false,
          });
        }}
        className="border-input bg-card focus-visible:ring-ring/50 h-11 w-full max-w-md rounded-lg border px-3 text-sm outline-none focus-visible:ring-3 md:h-9"
      >
        {room.groups.map((group) => (
          <optgroup key={group.key} label={group.name}>
            <option value={group.key}>
              {group.name} ({peopleText(group.people)})
            </option>
            {group.departments.map((d) => (
              <option key={d.hod_ref} value={`${group.key}|${d.hod_ref}`}>
                Under {d.head.display_name} ({peopleText(d.people)})
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {pending ? (
        <p className="text-muted-foreground text-xs">
          Changes not saved are dropped when you choose another group.
        </p>
      ) : null}
    </div>
  );
}

/** Each rating's share against the curve, highest first; a link to its people. */
function Tiles({
  distribution,
  selected,
  hrefFor,
}: {
  distribution: CalibrationDistribution;
  selected: string | null;
  hrefFor: (code: string) => string;
}) {
  const shares = shownShares(distribution).toReversed();
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))]">
      {shares.map((share) => (
        <li key={share.code}>
          <Link
            href={hrefFor(share.code)}
            scroll={false}
            aria-current={selected === share.code ? "true" : undefined}
            className={cn(
              "bg-surface-2 focus-visible:ring-ring/50 flex h-full flex-col gap-0.5 rounded-[10px] border border-transparent px-3.5 py-3 outline-none focus-visible:ring-3",
              selected === share.code ? "border-border-strong" : "",
            )}
            data-testid={`calibration-tile-${share.code}`}
          >
            <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
              <span
                aria-hidden
                className="size-2.5 rounded-[3px]"
                style={{ background: ratingColour(share.code) }}
              />
              {share.code}, {peopleText(share.count)}
            </span>
            <span className="text-2xl font-semibold tracking-tight tabular-nums">
              {shareText(share)}
            </span>
            <span className="text-muted-foreground text-xs tabular-nums">
              {againstText(share)}
            </span>
          </Link>
        </li>
      ))}
      <li className="bg-surface-2 flex flex-col gap-0.5 rounded-[10px] px-3.5 py-3">
        <span className="text-muted-foreground text-xs">The agreed curve</span>
        <span className="text-base font-semibold">Guidance, with flags</span>
        <span className="text-muted-foreground text-xs tabular-nums">
          {measuredText(distribution)}
        </span>
      </li>
    </ul>
  );
}

/** The bonus's cost of the changes not yet saved, as the pool estimates it. */
function Cost({ result }: { result: CostResult | null }) {
  if (result === null) return null;
  if (!result.ok) {
    return result.message ? (
      <p className="text-muted-foreground text-sm">{result.message}</p>
    ) : null;
  }
  return (
    <div className="flex flex-col gap-1" data-testid="calibration-cost">
      <p className="text-sm font-medium">Bonus cost of these changes</p>
      <ul className="flex flex-col gap-0.5 text-sm tabular-nums">
        {result.rows.map((row) => (
          <li key={row.currency}>
            {costText(row)}
            {row.unavailable > 0
              ? ` (${peopleText(row.unavailable)} not in the bonus snapshot)`
              : ""}
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground text-xs">{result.note}</p>
    </div>
  );
}

// ---- the people ---------------------------------------------------------------------

function segmentTitle(rating: Room["rating"]): string {
  if (rating === "all" || rating === null) return "Everyone";
  if (rating === "none") return "Waiting for a proposal";
  return `Rated ${rating}`;
}

function People({
  room,
  rows,
  onClose,
  waiting,
}: {
  room: Room;
  rows: CalibrationRow[];
  onClose: () => void;
  waiting: number;
}) {
  const others = (
    [
      ["all", "Show everyone"],
      ...(waiting > 0 ? [["none", "Show those waiting for a proposal"]] : []),
    ] as [string, string][]
  ).filter(([key]) => key !== room.rating);
  return (
    <section
      aria-labelledby="people-heading"
      className={cn(PANEL, "gap-3")}
      data-testid="calibration-people"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2
          id="people-heading"
          className="title-section flex items-center gap-2"
        >
          {room.rating && LOW_TO_HIGH.includes(room.rating as RatingCode) ? (
            <span
              aria-hidden
              className="size-3 rounded-[3px]"
              style={{ background: ratingColour(room.rating as RatingCode) }}
            />
          ) : null}
          {segmentTitle(room.rating)}
        </h2>
        <nav aria-label="Other lists" className="flex flex-wrap gap-3 text-sm">
          {others.map(([key, label]) => (
            <Link
              key={key}
              href={calibrationHref(room.plan_year, {
                group: room.group,
                department: room.department,
                rating: key,
              })}
              scroll={false}
              className="text-muted-foreground hover:text-foreground underline-offset-4 hover:underline"
            >
              {label}
            </Link>
          ))}
        </nav>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="ml-auto"
          onClick={onClose}
        >
          Close
        </Button>
      </div>
      <DataTable
        columns={columnsFor(room.plan_year)}
        data={rows}
        caption={`${segmentTitle(room.rating)}, ${groupTitle(room)}`}
        searchLabel="Search people"
        emptyMessage="Nobody here."
        getRowId={(row) => row.person.person_ref}
      />
    </section>
  );
}

function CodePill({ code }: { code: string | null }) {
  if (!code) return <span className="text-muted-foreground">None</span>;
  return (
    <span className="bg-surface-2 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold">
      <span
        aria-hidden
        className="size-2 rounded-full"
        style={{ background: ratingColour(code as RatingCode) }}
      />
      {code}
    </span>
  );
}

function RatingCell({ row }: { row: CalibrationRow }) {
  const { staged, move } = useRoom();
  const ref = row.person.person_ref;
  const chosen = staged[ref]?.code ?? row.code;
  if (row.code === null) {
    return (
      <span className="text-muted-foreground text-xs">
        Waiting for a proposal
      </span>
    );
  }
  const index = LOW_TO_HIGH.indexOf(chosen as RatingCode);
  const track = `linear-gradient(90deg, ${LOW_TO_HIGH.map(
    (code, i) =>
      `${ratingColour(code)} ${(i * 100) / LOW_TO_HIGH.length}% ${((i + 1) * 100) / LOW_TO_HIGH.length}%`,
  ).join(", ")})`;
  return (
    <div className="flex w-44 flex-col gap-0.5">
      <input
        type="range"
        min={0}
        max={LOW_TO_HIGH.length - 1}
        step={1}
        value={index}
        disabled={row.change_step === null}
        aria-label={`Rating for ${row.person.display_name}`}
        aria-valuetext={chosen ?? undefined}
        onChange={(event) => move(row, LOW_TO_HIGH[Number(event.target.value)])}
        className="rating-slider"
        style={
          {
            "--slider-track": track,
            "--thumb": ratingColour(chosen as RatingCode),
          } as React.CSSProperties
        }
      />
      <span
        aria-hidden
        className="text-muted-foreground flex justify-between px-0.5 text-[11px]"
      >
        {LOW_TO_HIGH.map((code) => (
          <span
            key={code}
            className={code === chosen ? "text-foreground font-bold" : ""}
          >
            {code}
          </span>
        ))}
      </span>
      {staged[ref] ? (
        <span className="text-xs">
          {row.code} to <span className="font-semibold">{chosen}</span>, not
          saved{" "}
          <button
            type="button"
            onClick={() => move(row, row.code as RatingCode)}
            className="text-info focus-visible:ring-ring/50 rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-3"
          >
            Undo
          </button>
        </span>
      ) : row.change_step === null ? (
        <span className="text-muted-foreground text-xs">
          {row.stage_words}, not yours to change now
        </span>
      ) : null}
    </div>
  );
}

function ReasonCell({ row }: { row: CalibrationRow }) {
  const { staged, setReason, setReasonCode, errors } = useRoom();
  const ref = row.person.person_ref;
  const id = useId();
  const item = staged[ref];
  if (!item) {
    return row.last_reason ? (
      <span className="flex max-w-72 flex-col gap-0.5">
        <span className="line-clamp-3 text-xs" dir="auto">
          {row.last_reason}
        </span>
        {row.last_by && row.last_at ? (
          <span className="text-muted-foreground text-[11px]">
            <span dir="auto">{row.last_by.display_name}</span>,{" "}
            {formatDay(row.last_at.slice(0, 10))}
          </span>
        ) : null}
      </span>
    ) : null;
  }
  const error = errors[ref];
  return (
    <span className="flex w-64 flex-col gap-1">
      <label htmlFor={`${id}-code`} className="sr-only">
        Reason code for {row.person.display_name}&apos;s change
      </label>
      <select
        id={`${id}-code`}
        value={item.reasonCode}
        aria-invalid={error && item.reasonCode === "" ? true : undefined}
        onChange={(event) =>
          setReasonCode(ref, event.target.value as ReasonCode | "")
        }
        className="border-input bg-card focus-visible:ring-ring/50 h-10 w-full rounded-md border px-2 text-xs outline-none focus-visible:ring-3 md:h-8"
      >
        <option value="">Reason code…</option>
        {REASON_CODES.map((code) => (
          <option key={code} value={code}>
            {REASON_CODE_LABELS[code]}
          </option>
        ))}
      </select>
      <label htmlFor={id} className="sr-only">
        Comment on {row.person.display_name}&apos;s change
      </label>
      <textarea
        id={id}
        rows={3}
        dir="auto"
        value={item.reason}
        maxLength={REASON_MAX}
        placeholder="Why this rating? Required."
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => setReason(ref, event.target.value)}
        className="border-input bg-card focus-visible:ring-ring/50 w-full rounded-md border px-2 py-1.5 text-xs outline-none focus-visible:ring-3"
      />
      {error ? (
        <span id={`${id}-error`} className="text-destructive text-xs">
          {error}
        </span>
      ) : null}
    </span>
  );
}

/** The person's rating and evidence pack (plan R3-2C) on the People tab. */
function personHref(year: number, ref: string): string {
  return `/ratings?tab=people&year=${year}&person=${encodeURIComponent(ref)}`;
}

const columnsFor = (year: number): DataTableColumn<CalibrationRow>[] => [
  {
    id: "person",
    accessorFn: (row) => row.person.display_name,
    header: "Person",
    cell: ({ row }) => (
      <span className="flex min-w-0 flex-col">
        <Link
          href={personHref(year, row.original.person.person_ref)}
          className="font-medium break-words underline-offset-4 hover:underline"
          dir="auto"
        >
          {row.original.person.display_name}
        </Link>
        <span className="text-muted-foreground font-mono text-xs">
          {row.original.person.person_ref}
          {row.original.grade ? `, ${row.original.grade}` : ""}
        </span>
      </span>
    ),
  },
  {
    id: "manager",
    accessorFn: (row) => row.manager?.display_name ?? "",
    header: "Line manager",
    meta: { hideOnPhone: true },
    cell: ({ getValue }) => <span dir="auto">{getValue<string>()}</span>,
  },
  {
    id: "requested",
    accessorFn: (row) => row.requested ?? "",
    header: "Manager's rating",
    cell: ({ row }) => <CodePill code={row.original.requested} />,
  },
  {
    id: "what",
    accessorFn: (row) => row.what_score ?? "",
    header: "What score",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ row }) => (
      <span className="tabular-nums">
        {formatPercent(row.original.what_score)}
      </span>
    ),
  },
  {
    id: "rating",
    accessorFn: (row) => row.code ?? "",
    header: "Calibrated rating",
    cell: ({ row }) => <RatingCell row={row.original} />,
  },
  {
    id: "reason",
    accessorFn: (row) => row.last_reason ?? "",
    header: "Reason",
    enableSorting: false,
    cell: ({ row }) => <ReasonCell row={row.original} />,
  },
];
