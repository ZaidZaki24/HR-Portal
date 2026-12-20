import React from 'react';

// One checkpoint record: the listener's takeaway and their Try Monday action.
export const CommitmentCard = ({ note, compact = false }) => (
  <article className={`rounded-xl bg-raised ${compact ? 'p-4' : 'p-5'} flex flex-col gap-4`}>
    <header className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="text-[15px] font-semibold text-fg leading-snug line-clamp-2">{note.track_title}</h3>
        {note.leader_name && (
          <p className="text-xs text-fg-muted mt-0.5 truncate">Picked by {note.leader_name}</p>
        )}
      </div>
      <time className="text-xs text-fg-subtle shrink-0 tabular-nums">{note.date}</time>
    </header>

    <div className="space-y-1">
      <p className="text-xs font-medium text-fg-subtle">Takeaway</p>
      <p className={`text-sm text-fg-muted leading-relaxed ${compact ? 'line-clamp-3' : ''}`}>
        {note.tempo_note || note.tunedin_note}
      </p>
    </div>

    {note.try_monday_action && (
      <div className="rounded-lg bg-white/[0.04] p-3 space-y-1">
        <p className="text-xs font-medium text-accent">Try Monday</p>
        <p className="text-sm text-fg leading-relaxed">{note.try_monday_action}</p>
      </div>
    )}
  </article>
);
