"use client";

/**
 * Things only the manager can move forward, worked out from their own data:
 * approvals that are waiting, candidates to review, and team resignations that
 * need a replacement raised.
 */
import * as React from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { taApi } from "@/lib/api";
import { relTime, toReview } from "./shared";

export function useNeedsYou(reqs: any[], resignations: any[], me: any) {
  const qc = useQueryClient();
  const remind = useMutation({
    mutationFn: (id: string) => taApi.resendApprovals(id),
    onSuccess: () => {
      toast.success("Reminder sent to the approvers who haven't signed off.");
      qc.invalidateQueries({ queryKey: ["manager-summary"] });
    },
    onError: (e: any) => toast.error(`The reminder wasn't sent: ${String(e.message || e)}`),
  });

  const items: { key: string; text: React.ReactNode; action: React.ReactNode }[] = [];
  const mine = (me?.email || "").toLowerCase();

  for (const res of resignations) {
    if ((res.line_manager_email || "").toLowerCase() !== mine) continue;
    if (res.status === "ACCEPTED") {
      items.push({
        key: `res-${res.resignation_id}`,
        text: <><b className="font-medium">{res.employee_name}</b> is leaving. Choose how to replace them: the options are in the email we sent you.</>,
        action: null,
      });
    } else if (res.route === "TALENT_ACQUISITION" && !res.requisition_id) {
      const q = new URLSearchParams({
        res: res.resignation_id, hiring_type: "resignation", job_title: res.position || "",
        department: res.department || "", division: res.division || "", location: res.location || "", grade: res.grade || "",
      }).toString();
      items.push({
        key: `res-${res.resignation_id}`,
        text: <>Raise a replacement for <b className="font-medium">{res.employee_name}</b>, {res.position}.</>,
        action: <Link href={`/talent-acquisition/new/classic?${q}`} className="font-medium text-primary hover:underline">Raise replacement</Link>,
      });
    }
  }
  for (const r of reqs) {
    if (r.status === "PENDING_APPROVAL" && r.approvals_total) {
      const left = r.approvals_total - r.approvals_done;
      items.push({
        key: `appr-${r.requisition_id}`,
        text: <><b className="font-medium">{r.job_title}</b> is waiting on {left} approver{left === 1 ? "" : "s"}, raised {relTime(r.created_at)}.</>,
        action: (
          <button
            type="button"
            onClick={() => remind.mutate(r.requisition_id)}
            disabled={remind.isPending}
            className="font-medium text-primary hover:underline disabled:opacity-50"
          >
            Send a reminder
          </button>
        ),
      });
    }
    const n = r.status === "POSTED" ? toReview(r) : 0;
    if (n) {
      items.push({
        key: `rev-${r.requisition_id}`,
        text: <><b className="font-medium">{n} candidate{n === 1 ? "" : "s"}</b> waiting for review on {r.job_title}.</>,
        action: <Link href={`/pipeline?job=${r.job_id}`} className="font-medium text-primary hover:underline">Review candidates</Link>,
      });
    }
  }
  return items;
}

export function NeedsYouList({ items }: { items: ReturnType<typeof useNeedsYou> }) {
  if (!items.length) {
    return <p className="py-6 text-center text-sm text-muted-foreground">Nothing needs you right now.</p>;
  }
  return (
    <ul className="-mx-5 -mb-5 divide-y divide-border border-t border-border">
      {items.map((i) => (
        <li key={i.key} className="px-5 py-3 text-sm">
          <p className="text-foreground">{i.text}</p>
          {i.action && <div className="mt-1">{i.action}</div>}
        </li>
      ))}
    </ul>
  );
}
