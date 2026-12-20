"use client";

import { useState } from "react";
import clsx from "clsx";
import { SheetUpload } from "./SheetUpload";
import { MasterFrameworkUpload } from "./MasterFrameworkUpload";
import type { Competency, Resource } from "@/lib/types";

type Tab = "framework" | "competencies" | "resources";

/**
 * Three ways in. The master upload is the headline: one sheet defines the
 * whole framework — competencies and roles together. The other two tabs edit
 * the competency library or the content catalogue on their own.
 */
export function FrameworkWorkspace({
  competencies,
  resources,
  roleCount,
}: {
  competencies: Competency[];
  resources: Resource[];
  roleCount: number;
}) {
  const [tab, setTab] = useState<Tab>("framework");

  const TABS: { id: Tab; label: string }[] = [
    { id: "framework", label: "Framework sheet" },
    { id: "competencies", label: "Competency library" },
    { id: "resources", label: "Content catalogue" },
  ];

  return (
    <div className="space-y-6">
      <div role="tablist" className="scroll-x -mb-px flex gap-1 border-b border-line">
        {TABS.map((t) => {
          const on = t.id === tab;
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={on}
              onClick={() => setTab(t.id)}
              className={clsx(
                "shrink-0 border-b-2 px-4 py-2.5 text-support transition-colors",
                on
                  ? "border-brand font-semibold text-fg"
                  : "border-transparent font-medium text-muted hover:text-fg",
              )}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === "framework" ? (
        <MasterFrameworkUpload liveCompetencies={competencies.length} liveRoles={roleCount} />
      ) : (
        <SheetUpload kind={tab} competencies={competencies} resources={resources} />
      )}
    </div>
  );
}
