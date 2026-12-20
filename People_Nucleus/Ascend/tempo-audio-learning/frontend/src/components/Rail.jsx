import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

// Horizontal, snap-scrolling shelf (Netflix/Spotify row) with paging arrows.
export const Rail = ({ title, subtitle, onSeeAll, children, index = 0 }) => {
  const scrollerRef = useRef(null);
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(false);

  const updateEdges = () => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanPrev(el.scrollLeft > 4);
    setCanNext(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  };

  useEffect(() => {
    updateEdges();
    const el = scrollerRef.current;
    if (!el) return undefined;
    const observer = new ResizeObserver(updateEdges);
    observer.observe(el);
    return () => observer.disconnect();
  }, [children]);

  const page = (direction) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * el.clientWidth * 0.85, behavior: 'smooth' });
  };

  const items = React.Children.toArray(children);
  if (items.length === 0) return null;

  const arrowClass =
    'press w-8 h-8 rounded-full bg-raised text-fg flex items-center justify-center cursor-pointer hover:bg-hover disabled:opacity-30 disabled:cursor-default';

  return (
    <section className="rise space-y-2" style={{ '--i': index }}>
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold tracking-tight text-fg truncate">{title}</h2>
          {subtitle && <p className="text-sm text-fg-muted mt-0.5 truncate">{subtitle}</p>}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onSeeAll && (
            <button
              onClick={onSeeAll}
              className="text-sm font-semibold text-fg-muted hover:text-fg hover:underline underline-offset-4 cursor-pointer mr-1"
            >
              Show all
            </button>
          )}
          <div className="hidden md:flex items-center gap-1.5">
            <button onClick={() => page(-1)} disabled={!canPrev} className={arrowClass} aria-label={`Scroll ${title} left`}>
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button onClick={() => page(1)} disabled={!canNext} className={arrowClass} aria-label={`Scroll ${title} right`}>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={scrollerRef}
        onScroll={updateEdges}
        className="no-scrollbar -mx-3 flex overflow-x-auto snap-x snap-mandatory scroll-px-3 px-0"
      >
        {items.map((child, i) => (
          <div key={child.key ?? i} className="snap-start shrink-0 w-[46%] sm:w-[200px] xl:w-[210px]">
            {child}
          </div>
        ))}
      </div>
    </section>
  );
};
