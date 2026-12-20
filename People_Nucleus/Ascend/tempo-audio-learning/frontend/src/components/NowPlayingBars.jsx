import React from 'react';

// Small animated equalizer shown next to the track that is currently playing.
export const NowPlayingBars = ({ isPlaying = true, className = '' }) => (
  <span className={`inline-flex items-end gap-[2px] h-3 text-accent ${className}`} aria-label="Now playing">
    {[0, 220, 440].map((delay) => (
      <span
        key={delay}
        className="eq-bar"
        style={{ animationDelay: `-${delay}ms`, animationPlayState: isPlaying ? 'running' : 'paused' }}
      />
    ))}
  </span>
);
