// Small shared helpers for the console's lists and records: search matching,
// initials, dates and status labels.

/** Same match rules the interview list has always used: name, reason, or short ID. */
export function matchesSearch(x, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return true;
  return (
    (x.employeeName && x.employeeName.toLowerCase().includes(q)) ||
    (x.employeeEmail && x.employeeEmail.toLowerCase().includes(q)) ||
    (x.primaryCategoryLabel && x.primaryCategoryLabel.toLowerCase().includes(q)) ||
    (x.primaryCategory && x.primaryCategory.toLowerCase().includes(q)) ||
    (x.shortId && x.shortId.toLowerCase().includes(q)) ||
    [x.department, x.team, x.grade, x.entityName, x.primaryDriverLabel, x.headline].some(v => v && String(v).toLowerCase().includes(q))
  );
}

export function getInitials(name) {
  if (!name || typeof name !== "string") return "EX";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function fmtWhen(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return "Unknown date";
  return `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · ${d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit"
  })}`;
}

export function statusMeta(status) {
  if (status === "completed") return { label: "Completed", tone: "emerald" };
  if (status === "timed_out") return { label: "Timed out", tone: "zinc" };
  if (status === "ended_early") return { label: "Ended early", tone: "ember" };
  return { label: "In progress", tone: "amber" };
}

export const SENTIMENTS = ["positive", "neutral", "difficult"];

export const sentimentTone = s => (s === "positive" ? "emerald" : s === "difficult" ? "rose" : "amber");
