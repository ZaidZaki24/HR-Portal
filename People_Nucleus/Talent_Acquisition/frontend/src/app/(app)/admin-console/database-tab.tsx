"use client";

/**
 * Admin Console → Database: every table in the Nucleus database.
 *
 * Two views, kept in the address (so Back and refresh work):
 *   1. All tables: searchable, filterable by kind, paged.
 *   2. One table: its fields (add / rename / delete a field across every
 *      record), its rows (search, page size, page jump) and each record
 *      (edit as a form or as JSON, add, delete).
 *
 * Locked: audit trails (they record every change made here) and tables holding
 * sign-in secrets (rows not shown). HR copies are editable (an edit stays until
 * HR changes that row); other modules' tables by primary key, columns untouched.
 * Credential fields arrive masked and stay unchanged when a record is saved.
 * Changes apply straight away everywhere in Nucleus (e.g. a deleted candidate
 * leaves the Candidate Pipeline).
 * Data: /admin/db/* (admin only; backend app/modules/db_admin).
 */
import * as React from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Lock, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { dbAdminApi } from "@/lib/api";
import { useUrlState } from "@/lib/nav-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type Kind = "nucleus" | "hr_copy" | "other";
type TableInfo = { table: string; name: string; kind: Kind; editable: boolean; fields_editable?: boolean; rows_hidden: boolean;
                   key_fields: string[]; note?: string | null; rows_estimate?: number | null };
type Attr = { name: string; type: string; filled: number; secret: boolean };
type Row = { key: Record<string, string> | null; record: Record<string, any>; removed?: boolean };
type Page = TableInfo & { rows: Row[]; attributes: Attr[]; total: number; offset: number; limit: number };

const KIND_LABEL: Record<Kind, string> = { nucleus: "Nucleus", hr_copy: "Copied from HR", other: "Other modules" };
const MASK = "••••••";
const TABLES_PER_PAGE = 25;
const SIZES = ["25", "50", "100", "200"];
const errorText = (e: any) => String(e?.message || e).replace(/^\d+:\s*/, "").replace(/^\{"detail":"|"\}$/g, "");

function cell(v: any): string {
  if (v === null || v === undefined || v === "") return "–";
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  return s.length > 60 ? `${s.slice(0, 57)}…` : s;
}

export function DatabaseTab() {
  const [s, set] = useUrlState({ db: "", kind: "all", tq: "", tpage: "1", q: "", page: "1", size: "50" });
  return s.db
    ? <TableView key={s.db} s={s} set={set} />
    : <TableList s={s} set={set} />;
}

type UrlState = { db: string; kind: string; tq: string; tpage: string; q: string; page: string; size: string };
type SetUrl = (patch: Partial<UrlState>) => void;

// ── View 1: all tables ──────────────────────────────────────────────────────
function TableList({ s, set }: { s: UrlState; set: SetUrl }) {
  const list = useQuery({ queryKey: ["db-tables"], queryFn: () => dbAdminApi.tables() as Promise<{ tables: TableInfo[] }> });
  const all = list.data?.tables || [];
  const counts = { all: all.length, nucleus: 0, hr_copy: 0, other: 0 } as Record<string, number>;
  all.forEach((t) => { counts[t.kind] += 1; });
  const shown = all.filter((t) => (s.kind === "all" || t.kind === s.kind)
    && (!s.tq || `${t.name} ${t.table}`.toLowerCase().includes(s.tq.toLowerCase())));
  const page = Math.max(1, Number(s.tpage) || 1);
  const slice = shown.slice((page - 1) * TABLES_PER_PAGE, page * TABLES_PER_PAGE);

  return (
    <div className="space-y-4">
      <div className="max-w-3xl">
        <h2 className="font-heading text-lg font-bold">Database</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Every table in the Nucleus database. Open one to see and change its fields and records; changes apply straight away across Nucleus and are recorded in the security audit.
        </p>
      </div>
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
            <Input className="pl-8" placeholder="Find a table" value={s.tq} aria-label="Find a table"
              onChange={(e) => set({ tq: e.target.value, tpage: "1" })} />
          </div>
          {(["all", "nucleus", "hr_copy", "other"] as const).map((k) => (
            <Button key={k} size="sm" variant={s.kind === k ? "default" : "outline"} onClick={() => set({ kind: k, tpage: "1" })}>
              {k === "all" ? "All" : KIND_LABEL[k]} · {counts[k]}
            </Button>
          ))}
        </div>
        {list.isLoading ? <Skeleton className="mt-4 h-96 w-full" /> : list.error ? (
          <p className="mt-4 text-sm text-danger">{errorText(list.error)}</p>
        ) : !shown.length ? (
          <p className="mt-4 text-sm text-muted-foreground">No table matches.</p>
        ) : (
          <>
            <div className="mt-3 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow><TableHead>Table</TableHead><TableHead>Kind</TableHead><TableHead className="text-right">Rows</TableHead><TableHead>Access</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {slice.map((t) => (
                    <TableRow key={t.table} className="cursor-pointer" tabIndex={0}
                      onClick={() => set({ db: t.table, q: "", page: "1" })}
                      onKeyDown={(e) => { if (e.key === "Enter") set({ db: t.table, q: "", page: "1" }); }}>
                      <TableCell>
                        <span className="font-medium text-primary">{t.name}</span>
                        {t.name !== t.table && <span className="ml-2 font-mono text-xs text-muted-foreground">{t.table}</span>}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{KIND_LABEL[t.kind]}</TableCell>
                      <TableCell className="text-right tabular-nums">{t.rows_estimate != null ? t.rows_estimate.toLocaleString() : "–"}</TableCell>
                      <TableCell>{t.editable ? <Badge variant="success">Can edit</Badge> : <Badge variant="muted"><Lock className="mr-1 h-3 w-3" />Read-only</Badge>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <Pager total={shown.length} page={page} size={TABLES_PER_PAGE} noun="tables" onPage={(p) => set({ tpage: String(p) })} />
          </>
        )}
      </Card>
    </div>
  );
}

// ── Pagination ──────────────────────────────────────────────────────────────
function Pager({ total, page, size, noun, onPage, onSize }: {
  total: number; page: number; size: number; noun: string; onPage: (p: number) => void; onSize?: (s: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / size));
  const [jump, setJump] = React.useState(String(page));
  React.useEffect(() => setJump(String(page)), [page]);
  const go = (p: number) => onPage(Math.min(pages, Math.max(1, p)));
  const from = total ? (page - 1) * size + 1 : 0;
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
      <span className="tabular-nums text-muted-foreground">{from.toLocaleString()}–{Math.min(page * size, total).toLocaleString()} of {total.toLocaleString()} {noun}</span>
      <div className="flex flex-wrap items-center gap-2">
        {onSize && (
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground">Per page</span>
            <Select value={String(size)} onValueChange={(v) => onSize(Number(v))}>
              <SelectTrigger className="h-9 w-20" aria-label="Rows per page"><SelectValue /></SelectTrigger>
              <SelectContent>{SIZES.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
        <Button variant="outline" size="icon" aria-label="First page" disabled={page <= 1} onClick={() => go(1)}><ChevronsLeft className="h-4 w-4" /></Button>
        <Button variant="outline" size="icon" aria-label="Previous page" disabled={page <= 1} onClick={() => go(page - 1)}><ChevronLeft className="h-4 w-4" /></Button>
        <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); go(Number(jump) || 1); }}>
          <span className="text-muted-foreground">Page</span>
          <Input className="h-9 w-16 text-center" value={jump} onChange={(e) => setJump(e.target.value.replace(/\D/g, ""))}
            onBlur={() => go(Number(jump) || 1)} aria-label="Page number" inputMode="numeric" />
          <span className="text-muted-foreground">of {pages.toLocaleString()}</span>
        </form>
        <Button variant="outline" size="icon" aria-label="Next page" disabled={page >= pages} onClick={() => go(page + 1)}><ChevronRight className="h-4 w-4" /></Button>
        <Button variant="outline" size="icon" aria-label="Last page" disabled={page >= pages} onClick={() => go(pages)}><ChevronsRight className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}

// ── View 2: one table ───────────────────────────────────────────────────────
function TableView({ s, set }: { s: UrlState; set: SetUrl }) {
  const qc = useQueryClient();
  const table = s.db;
  const size = SIZES.includes(s.size) ? Number(s.size) : 50;
  const page = Math.max(1, Number(s.page) || 1);
  const [q, setQ] = React.useState(s.q);
  React.useEffect(() => {
    const t = setTimeout(() => { if (q !== s.q) set({ q, page: "1" }); }, 350);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const [record, setRecord] = React.useState<{ mode: "add" | "edit"; row?: Row } | null>(null);
  const [field, setField] = React.useState<{ mode: "add" | "rename" | "delete"; attr?: Attr } | null>(null);

  const data = useQuery({
    queryKey: ["db-table", table, s.q, page, size],
    queryFn: () => dbAdminApi.table(table, s.q, (page - 1) * size, size) as Promise<Page>,
    placeholderData: keepPreviousData,
  });
  const d = data.data;
  const refresh = () => { qc.invalidateQueries({ queryKey: ["db-table", table] }); qc.invalidateQueries({ queryKey: ["db-tables"] }); };
  const back = <Button variant="ghost" className="-ml-2" onClick={() => set({ db: "", q: "", page: "1" })}><ArrowLeft className="h-4 w-4" /> All tables</Button>;

  if (data.isLoading) return <div className="space-y-3">{back}<Skeleton className="h-96 w-full" /></div>;
  if (data.error || !d) return <div className="space-y-3">{back}<Card className="p-6 text-sm text-danger">{errorText(data.error) || "Couldn't load this table."}</Card></div>;

  const keys = d.key_fields;
  const columns = [...keys.filter((k) => d.attributes.some((a) => a.name === k)),
                   ...d.attributes.map((a) => a.name).filter((n) => !keys.includes(n))];
  const sampled = Math.min(d.total, 2000);
  const pages = Math.max(1, Math.ceil(d.total / size));

  return (
    <div className="min-w-0 space-y-4">
      {back}
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="flex flex-wrap items-center gap-2 font-heading text-lg font-bold">
              {d.name}
              <Badge variant={d.kind === "nucleus" ? "default" : d.kind === "hr_copy" ? "secondary" : "muted"}>{KIND_LABEL[d.kind]}</Badge>
              {d.editable ? <Badge variant="success">Can edit</Badge> : <Badge variant="outline"><Lock className="mr-1 h-3 w-3" />Read-only</Badge>}
            </h3>
            <p className="mt-0.5 font-mono text-xs text-muted-foreground">{d.table}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {d.total.toLocaleString()} {s.q ? "matching records" : "records"} · {d.attributes.length} fields{keys.length ? ` · key: ${keys.join(" + ")}` : ""}
            </p>
            {d.note && <p className="mt-1 text-xs text-muted-foreground">{d.note}</p>}
          </div>
        </div>
      </Card>

      {/* Fields */}
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="font-heading text-base font-bold">Fields ({d.attributes.length})</h4>
            <p className="text-xs text-muted-foreground">
              {d.fields_editable ? "Adding, renaming or deleting a field changes every record in this table."
                : d.kind === "other" ? "These columns belong to the module that owns this table." : "Fields can't be changed in this table."}
            </p>
          </div>
          {d.fields_editable && <Button variant="outline" onClick={() => setField({ mode: "add" })}><Plus className="h-4 w-4" /> Add field</Button>}
        </div>
        <div className="mt-3 max-h-80 overflow-auto rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow><TableHead>Field</TableHead><TableHead>Type</TableHead><TableHead className="text-right">Filled in</TableHead>{d.fields_editable && <TableHead className="text-right">Actions</TableHead>}</TableRow>
            </TableHeader>
            <TableBody>
              {d.attributes.map((a) => {
                const locked = (d.kind === "nucleus" && keys.includes(a.name)) || a.secret;
                return (
                  <TableRow key={a.name}>
                    <TableCell className="font-mono text-xs">
                      {a.name}{keys.includes(a.name) && <Badge variant="muted" className="ml-2">key</Badge>}
                      {a.secret && <Badge variant="warning" className="ml-2">hidden</Badge>}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{a.type}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{sampled ? `${Math.round((100 * a.filled) / sampled)}%` : "–"}</TableCell>
                    {d.fields_editable && (
                      <TableCell className="text-right">
                        {locked ? <span className="text-xs text-muted-foreground">Locked</span> : (
                          <span className="inline-flex gap-1">
                            <Button size="sm" variant="ghost" onClick={() => setField({ mode: "rename", attr: a })}><Pencil className="h-3.5 w-3.5" /> Rename</Button>
                            <Button size="sm" variant="ghost" className="text-danger" onClick={() => setField({ mode: "delete", attr: a })}><Trash2 className="h-3.5 w-3.5" /> Delete</Button>
                          </span>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </Card>

      {/* Records */}
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h4 className="font-heading text-base font-bold">Records</h4>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
              <Input className="pl-8" placeholder="Search any value" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search records" disabled={d.rows_hidden} />
            </div>
            {d.editable && <Button onClick={() => setRecord({ mode: "add" })}><Plus className="h-4 w-4" /> Add record</Button>}
          </div>
        </div>

        {d.rows_hidden ? (
          <p className="mt-4 text-sm text-muted-foreground">This table holds sign-in secrets, so its records aren&apos;t shown.</p>
        ) : d.rows.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">{s.q ? "No record matches that search." : page > pages ? "This page is past the end." : "This table is empty."}</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>{columns.map((c) => <TableHead key={c} className="whitespace-nowrap font-mono text-xs">{c}</TableHead>)}</TableRow>
              </TableHeader>
              <TableBody>
                {d.rows.map((r, i) => (
                  <TableRow key={r.key ? JSON.stringify(r.key) : i} className={`cursor-pointer ${r.removed ? "opacity-50" : ""}`}
                    onClick={() => setRecord({ mode: "edit", row: r })} tabIndex={0}
                    onKeyDown={(e) => { if (e.key === "Enter") setRecord({ mode: "edit", row: r }); }}>
                    {columns.map((c) => <TableCell key={c} className="whitespace-nowrap text-xs">{cell(r.record[c])}</TableCell>)}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {!d.rows_hidden && d.total > 0 && (
          <Pager total={d.total} page={page} size={size} noun="records"
            onPage={(p) => set({ page: String(p) })} onSize={(n) => set({ size: String(n), page: "1" })} />
        )}
      </Card>

      {record && <RecordDialog page={d} mode={record.mode} row={record.row} onClose={() => setRecord(null)} onSaved={refresh} />}
      {field && <FieldDialog page={d} mode={field.mode} attr={field.attr} sampled={sampled} onClose={() => setField(null)} onSaved={refresh} />}
    </div>
  );
}

// ── Field dialog: add / rename / delete across every record ─────────────────
type ValueKind = "text" | "number" | "yesno" | "empty" | "json";

function parseValue(kind: ValueKind, text: string, flag: boolean): { ok: boolean; value?: any } {
  if (kind === "empty") return { ok: true, value: null };
  if (kind === "yesno") return { ok: true, value: flag };
  if (kind === "number") { const n = Number(text); return Number.isFinite(n) && text.trim() !== "" ? { ok: true, value: n } : { ok: false }; }
  if (kind === "json") { try { return { ok: true, value: JSON.parse(text) }; } catch { return { ok: false }; } }
  return { ok: true, value: text };
}

function FieldDialog({ page, mode, attr, sampled, onClose, onSaved }: {
  page: Page; mode: "add" | "rename" | "delete"; attr?: Attr; sampled: number; onClose: () => void; onSaved: () => void;
}) {
  const [name, setName] = React.useState(mode === "rename" ? attr?.name || "" : "");
  const [kind, setKind] = React.useState<ValueKind>("text");
  const [text, setText] = React.useState("");
  const [flag, setFlag] = React.useState(false);
  const [confirm, setConfirm] = React.useState("");
  const pct = attr && sampled ? Math.round((100 * attr.filled) / sampled) : 0;

  const go = useMutation({
    mutationFn: () => {
      if (mode === "add") {
        const v = parseValue(kind, text, flag);
        if (!v.ok) throw new Error(kind === "number" ? "Enter a number." : "That isn't valid JSON.");
        return dbAdminApi.field({ table: page.table, action: "add", name: name.trim(), default: v.value });
      }
      if (mode === "rename") return dbAdminApi.field({ table: page.table, action: "rename", name: attr!.name, new_name: name.trim() });
      return dbAdminApi.field({ table: page.table, action: "delete", name: attr!.name, confirm });
    },
    onSuccess: (r: any) => {
      const n = Number(r?.records_changed || 0).toLocaleString();
      toast.success(mode === "add" ? `Field added to ${n} records` : mode === "rename" ? `Field renamed in ${n} records` : `Field deleted from ${n} records`);
      onSaved(); onClose();
    },
    onError: (e) => toast.error(errorText(e)),
  });

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{mode === "add" ? `Add a field to ${page.name}` : mode === "rename" ? `Rename "${attr?.name}"` : `Delete "${attr?.name}"`}</DialogTitle>
          <DialogDescription>
            {mode === "add" ? "Every record that doesn't have this field gets it, set to the value below."
              : mode === "rename" ? "The field is renamed in every record that has it. Nucleus pages that read the old name will stop seeing it."
              : `This removes the field and its value from every record (about ${pct}% of records have it). It can't be undone.`}
          </DialogDescription>
        </DialogHeader>
        {mode === "delete" ? (
          <div className="space-y-1.5">
            <Label htmlFor="confirm-field">Type <span className="font-mono font-semibold">{attr?.name}</span> to confirm</Label>
            <Input id="confirm-field" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="field-name">{mode === "rename" ? "New name" : "Field name"}</Label>
              <Input id="field-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. cost_center" autoComplete="off" />
              <p className="text-xs text-muted-foreground">Letters, digits and _ only; start with a letter.</p>
            </div>
            {mode === "add" && (
              <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
                <div className="space-y-1.5">
                  <Label>Type</Label>
                  <Select value={kind} onValueChange={(v) => setKind(v as ValueKind)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="text">Text</SelectItem><SelectItem value="number">Number</SelectItem>
                      <SelectItem value="yesno">Yes / no</SelectItem><SelectItem value="empty">Empty</SelectItem>
                      <SelectItem value="json">List / object (JSON)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="field-value">Starting value</Label>
                  {kind === "yesno" ? <div className="flex h-10 items-center gap-2"><Switch id="field-value" checked={flag} onCheckedChange={setFlag} /><span className="text-sm">{flag ? "Yes" : "No"}</span></div>
                    : kind === "empty" ? <p className="flex h-10 items-center text-sm text-muted-foreground">Left empty</p>
                    : <Input id="field-value" value={text} onChange={(e) => setText(e.target.value)} inputMode={kind === "number" ? "decimal" : undefined}
                        placeholder={kind === "json" ? '["a", "b"] or {"k": 1}' : ""} />}
                </div>
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant={mode === "delete" ? "destructive" : "default"} loading={go.isPending}
            disabled={mode === "delete" ? confirm.trim() !== attr?.name : !name.trim()} onClick={() => go.mutate()}>
            {mode === "add" ? "Add field" : mode === "rename" ? "Rename field" : "Delete field"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Record dialog: form or JSON; add / edit / delete ────────────────────────
type FormField = { name: string; kind: ValueKind; text: string; flag: boolean; secret: boolean };

function toForm(rec: Record<string, any>): FormField[] {
  return Object.entries(rec).map(([name, v]) => {
    const secret = v === MASK;
    if (v === null || v === undefined) return { name, kind: "empty", text: "", flag: false, secret };
    if (typeof v === "boolean") return { name, kind: "yesno", text: "", flag: v, secret };
    if (typeof v === "number") return { name, kind: "number", text: String(v), flag: false, secret };
    if (typeof v === "object") return { name, kind: "json", text: JSON.stringify(v, null, 2), flag: false, secret };
    return { name, kind: "text", text: String(v), flag: false, secret };
  });
}

function fromForm(fields: FormField[]): { ok: true; record: Record<string, any> } | { ok: false; error: string } {
  const out: Record<string, any> = {};
  for (const f of fields) {
    if (!f.name.trim()) continue;
    if (f.kind === "empty" && f.text.trim() !== "") { out[f.name] = f.text; continue; }
    const v = parseValue(f.kind, f.text, f.flag);
    if (!v.ok) return { ok: false, error: `"${f.name}": ${f.kind === "number" ? "enter a number" : "not valid JSON"}.` };
    out[f.name] = v.value;
  }
  return { ok: true, record: out };
}

function RecordDialog({ page, mode, row, onClose, onSaved }: {
  page: Page; mode: "add" | "edit"; row?: Row; onClose: () => void; onSaved: () => void;
}) {
  const initial = React.useMemo<Record<string, any>>(() => {
    if (row) return row.record;
    const sample = page.rows[0]?.record || {};
    const t: Record<string, any> = {};
    for (const k of page.key_fields) t[k] = k === "tenant_id" ? sample.tenant_id ?? "" : "";
    for (const a of page.attributes) if (!(a.name in t) && !a.secret) t[a.name] = "";
    return t;
  }, [page, row]);
  const editable = page.editable;
  const [view, setView] = React.useState<"form" | "json">("form");
  const [fields, setFields] = React.useState<FormField[]>(() => toForm(initial));
  const [json, setJson] = React.useState(() => JSON.stringify(initial, null, 2));
  const [newName, setNewName] = React.useState("");
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const isKey = (n: string) => page.key_fields.includes(n);
  const patch = (i: number, p: Partial<FormField>) => setFields((fs) => fs.map((f, j) => (j === i ? { ...f, ...p } : f)));

  const switchView = (v: "form" | "json") => {
    if (v === view) return;
    if (v === "json") {
      const r = fromForm(fields);
      if (!r.ok) { toast.error(r.error); return; }
      setJson(JSON.stringify(r.record, null, 2));
    } else {
      try { setFields(toForm(JSON.parse(json))); } catch { toast.error("Fix the JSON first."); return; }
    }
    setView(v);
  };
  const current = (): Record<string, any> | null => {
    let rec: Record<string, any>;
    if (view === "form") {
      const r = fromForm(fields);
      if (!r.ok) { toast.error(r.error); return null; }
      rec = r.record;
    } else {
      try { rec = JSON.parse(json); } catch { toast.error("That isn't valid JSON."); return null; }
      if (!rec || typeof rec !== "object" || Array.isArray(rec)) { toast.error("The record must be a JSON object."); return null; }
    }
    // In a new record, blank fields mean "not filled in".
    return mode === "add" ? Object.fromEntries(Object.entries(rec).filter(([, x]) => x !== "")) : rec;
  };

  const save = useMutation({
    mutationFn: (record: Record<string, any>) => mode === "add" ? dbAdminApi.add(page.table, record) : dbAdminApi.edit(page.table, row!.key!, record),
    onSuccess: () => { toast.success(mode === "add" ? "Record added" : "Record saved"); onSaved(); onClose(); },
    onError: (e) => toast.error(errorText(e)),
  });
  const del = useMutation({
    mutationFn: () => dbAdminApi.remove(page.table, row!.key!),
    onSuccess: () => { toast.success("Record deleted"); onSaved(); onClose(); },
    onError: (e) => toast.error(errorText(e)),
  });

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{mode === "add" ? `Add a record to ${page.name}` : editable ? "Edit record" : "Record"}</DialogTitle>
          <DialogDescription>
            {mode === "add" ? `${page.key_fields.join(" and ")} ${page.key_fields.length > 1 ? "are" : "is"} required. Leave other fields blank to skip them.`
              : editable ? `Key fields (${page.key_fields.join(", ")}) can't change. Hidden values (${MASK}) stay as they are.`
              : page.note || "This table is read-only."}
            {row?.removed ? " This row is no longer in HR." : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="flex gap-1">
          <Button size="sm" variant={view === "form" ? "default" : "outline"} onClick={() => switchView("form")}>Form</Button>
          <Button size="sm" variant={view === "json" ? "default" : "outline"} onClick={() => switchView("json")}>JSON</Button>
        </div>

        {view === "json" ? (
          <Textarea value={json} onChange={(e) => setJson(e.target.value)} readOnly={!editable}
            className="h-80 font-mono text-xs" spellCheck={false} aria-label="Record as JSON" />
        ) : (
          <div className="space-y-3">
            {fields.map((f, i) => {
              const locked = !editable || f.secret || (mode === "edit" && isKey(f.name));
              return (
                <div key={i} className="grid gap-1.5 sm:grid-cols-[12rem_1fr_auto] sm:items-start">
                  <Label className="pt-2 font-mono text-xs">
                    {f.name}{isKey(f.name) && <Badge variant="muted" className="ml-1">key</Badge>}
                  </Label>
                  {f.kind === "yesno" ? (
                    <div className="flex h-10 items-center gap-2"><Switch checked={f.flag} disabled={locked} onCheckedChange={(v) => patch(i, { flag: v })} /><span className="text-sm">{f.flag ? "Yes" : "No"}</span></div>
                  ) : f.kind === "json" ? (
                    <Textarea value={f.text} readOnly={locked} onChange={(e) => patch(i, { text: e.target.value })} className="min-h-20 font-mono text-xs" spellCheck={false} />
                  ) : (
                    <Input value={f.secret ? MASK : f.text} readOnly={locked} placeholder={f.kind === "empty" ? "empty" : ""}
                      inputMode={f.kind === "number" ? "decimal" : undefined} onChange={(e) => patch(i, { text: e.target.value })} />
                  )}
                  {editable && !isKey(f.name) && !f.secret ? (
                    <Button size="icon" variant="ghost" aria-label={`Remove ${f.name} from this record`} onClick={() => setFields((fs) => fs.filter((_, j) => j !== i))}><X className="h-4 w-4" /></Button>
                  ) : <span className="hidden w-9 sm:block" />}
                </div>
              );
            })}
            {editable && (
              <form className="flex gap-2 border-t border-border pt-3" onSubmit={(e) => {
                e.preventDefault();
                const n = newName.trim();
                if (!n) return;
                if (fields.some((f) => f.name === n)) { toast.error(`"${n}" is already in this record.`); return; }
                setFields((fs) => [...fs, { name: n, kind: "text", text: "", flag: false, secret: false }]);
                setNewName("");
              }}>
                <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Add a field to this record" aria-label="New field name" />
                <Button type="submit" variant="outline"><Plus className="h-4 w-4" /> Add</Button>
              </form>
            )}
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          {mode === "edit" && editable ? (
            <Button variant={confirmDelete ? "destructive" : "outline"} loading={del.isPending}
              onClick={() => (confirmDelete ? del.mutate() : setConfirmDelete(true))}>
              <Trash2 className="h-4 w-4" /> {confirmDelete ? "Click again to delete" : "Delete record"}
            </Button>
          ) : <span />}
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>{editable ? "Cancel" : "Close"}</Button>
            {editable && (
              <Button loading={save.isPending} onClick={() => { const r = current(); if (r) save.mutate(r); }}>
                {mode === "add" ? "Add record" : "Save changes"}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

