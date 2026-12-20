import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';

const Level = ({ level }) => (
  <span className={`font-mono text-[10px] tracking-[0.16em] uppercase shrink-0 ${level === 'Executive' ? 'text-accent' : 'text-fg-subtle'}`}>
    {level}
  </span>
);

// Compact, accessible persona picker (listbox): arrow keys, Home/End, Enter, Escape, type-ahead.
export const PersonaSelect = ({ personas, value, onChange, id }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef(null);
  const listRef = useRef(null);
  const typeahead = useRef({ text: '', at: 0 });
  const listId = useId();

  const selected = personas.find((p) => p.id === value) || personas[0];

  useEffect(() => {
    if (!isOpen) return undefined;
    const onPointer = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setIsOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) listRef.current?.querySelector(`[data-index="${activeIndex}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, activeIndex]);

  const open = () => {
    setActiveIndex(Math.max(0, personas.findIndex((p) => p.id === selected?.id)));
    setIsOpen(true);
  };

  const choose = (index) => {
    onChange(personas[index].id);
    setIsOpen(false);
  };

  const onKeyDown = (e) => {
    if (!isOpen) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        open();
      }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIndex((i) => Math.min(personas.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIndex((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setActiveIndex(0); }
    else if (e.key === 'End') { e.preventDefault(); setActiveIndex(personas.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(activeIndex); }
    else if (e.key === 'Escape' || e.key === 'Tab') { setIsOpen(false); }
    else if (e.key.length === 1) {
      const now = Date.now();
      const t = typeahead.current;
      t.text = (now - t.at < 600 ? t.text : '') + e.key.toLowerCase();
      t.at = now;
      const match = personas.findIndex((p) => p.name.toLowerCase().startsWith(t.text));
      if (match >= 0) setActiveIndex(match);
    }
  };

  if (!selected) return null;

  return (
    <div className="relative" ref={rootRef}>
      <button
        id={id}
        type="button"
        onClick={() => (isOpen ? setIsOpen(false) : open())}
        onKeyDown={onKeyDown}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={listId}
        aria-activedescendant={isOpen ? `${listId}-${activeIndex}` : undefined}
        className="w-full h-14 pl-2 pr-3.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.08] ring-1 ring-white/10 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none flex items-center gap-3 text-left cursor-pointer transition-colors duration-150"
      >
        <img src={selected.avatar} alt="" className="w-10 h-10 rounded-full object-cover shrink-0" />
        <span className="min-w-0 flex-1 text-[15px] font-medium text-fg truncate">{selected.name}</span>
        <Level level={selected.org_level} />
        <ChevronsUpDown className="w-4 h-4 text-fg-subtle shrink-0" />
      </button>

      {isOpen && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label="Personas"
          className="animate-in fade-in zoom-in-95 origin-top absolute left-0 right-0 top-full mt-2 z-20 max-h-[min(320px,50vh)] overflow-y-auto custom-scrollbar rounded-xl bg-raised ring-1 ring-white/10 p-1.5 shadow-2xl shadow-black/60"
        >
          {personas.map((p, i) => {
            const isSelected = p.id === selected.id;
            return (
              <li
                key={p.id}
                id={`${listId}-${i}`}
                data-index={i}
                role="option"
                aria-selected={isSelected}
                onPointerEnter={() => setActiveIndex(i)}
                onClick={() => choose(i)}
                className={`h-12 px-2 rounded-lg flex items-center gap-3 cursor-pointer ${i === activeIndex ? 'bg-white/[0.07]' : ''}`}
              >
                <img src={p.avatar} alt="" className="w-8 h-8 rounded-full object-cover shrink-0" />
                <span className="min-w-0 flex-1 text-sm font-medium text-fg truncate">{p.name}</span>
                <Level level={p.org_level} />
                <Check className={`w-4 h-4 shrink-0 ${isSelected ? 'text-accent' : 'invisible'}`} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
