import { connection } from "next/server";

import { apiClient } from "@/lib/api/server";

// Phase 0 smoke page: proves web app -> backend -> database end to end.
// Outside the signed-in shell, so it works before anyone signs in.

type Row = { label: string; value: string };

async function loadRows(): Promise<Row[]> {
  try {
    // 503 (database unreachable) carries the same body as 200; any other
    // error is a problem (docs/api_contract.md, "Errors").
    const api = await apiClient();
    const { data, error } = await api.GET("/api/v1/health/ready");
    const health = data ?? (error && "database" in error ? error : undefined);
    if (!health) {
      return [{ label: "Backend", value: "error" }];
    }
    return [
      { label: "Backend", value: health.status },
      { label: "Database", value: health.database },
      { label: "Schema revision", value: health.schema_revision ?? "none" },
    ];
  } catch {
    return [{ label: "Backend", value: "unreachable" }];
  }
}

export default async function Home() {
  await connection();
  const rows = await loadRows();

  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-8">
      <h1 className="text-lg font-semibold">
        JazzWorld Performance &amp; Reward
      </h1>
      <p className="text-muted-foreground text-sm">System status</p>
      <dl className="divide-border border-border mt-4 divide-y border-y text-sm">
        {rows.map((row) => (
          <div key={row.label} className="flex justify-between gap-4 py-2">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="font-mono tabular-nums">{row.value}</dd>
          </div>
        ))}
      </dl>
    </main>
  );
}
