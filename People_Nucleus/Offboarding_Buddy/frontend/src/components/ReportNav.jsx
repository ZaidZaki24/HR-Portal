import React, { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";

/**
 * Sticky section nav & tab switcher for reports.
 *
 * Supports both:
 * 1. Tabbed mode: when onSelectTab is provided, clicking selects the view tab.
 * 2. Continuous scroll mode: tracks active section with IntersectionObserver and smooth scrolls.
 */
export default function ReportNav({ sections, activeTab, onSelectTab }) {
  const isTabMode = !!onSelectTab;
  const [active, setActive] = useState(sections[0]?.id);
  const lockRef = useRef(0);

  useEffect(() => {
    if (isTabMode || !sections.length) return undefined;

    const io = new IntersectionObserver(
      entries => {
        if (Date.now() < lockRef.current) return;
        const visible = entries
          .filter(e => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      { rootMargin: "-72px 0px -62% 0px", threshold: 0 }
    );

    sections.forEach(s => {
      const el = document.getElementById(s.id);
      if (el) io.observe(el);
    });
    return () => io.disconnect();
  }, [sections, isTabMode]);

  function handleClick(id) {
    if (isTabMode) {
      onSelectTab(id);
      return;
    }
    const el = document.getElementById(id);
    if (!el) return;
    lockRef.current = Date.now() + 700;
    setActive(id);
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  if (!sections || sections.length < 2) return null;

  const currentActive = isTabMode ? activeTab : active;

  return (
    <nav
      className="sticky top-[76px] z-20 my-6 flex w-fit max-w-full gap-1 overflow-x-auto rounded-full glass-pop p-1"
      aria-label="Report navigation"
    >
      {sections.map(s => {
        const on = currentActive === s.id;
        const Icon = typeof s.icon === "string" ? null : s.icon;
        return (
          <button
            key={s.id}
            type="button"
            aria-current={on ? "true" : undefined}
            onClick={() => handleClick(s.id)}
            className={`relative flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors ${on ? "text-white" : "text-zinc-500 hover:text-zinc-900"}`}
          >
            {on && <motion.span layoutId="reportTabPill" className="nav-active absolute inset-0 rounded-full bg-zinc-900" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
            {Icon ? <Icon size={14} className="relative z-10" /> : s.icon && <span className="relative z-10">{s.icon}</span>}
            <span className="relative z-10 whitespace-nowrap">{s.label}</span>
            {s.count != null && (
              <span className={`relative z-10 rounded-full px-1.5 text-[11px] font-bold ${on ? "bg-white/15" : "bg-slate-100 text-zinc-500"}`}>{s.count}</span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
