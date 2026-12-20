import React, { useState, useEffect } from 'react';
import { useAudio } from '../context/AudioContext';
import { Rail } from './Rail';
import { TrackCard } from './TrackCard';

// TF-IDF recommendations from the backend, shown as a rail with match scores.
export const RecommendedNextStep = ({ onOpenDetails, index = 3 }) => {
  const [recommendations, setRecommendations] = useState([]);
  const [isLoading, setIsLoading] = useState(true);

  const { selectedTrack, setSelectedTrack, userProfile, activeUserId } = useAudio();

  const fetchRecommendations = async () => {
    try {
      setIsLoading(true);
      const res = await fetch(`/api/recommendations/${activeUserId || 3}`);
      if (res.ok) {
        const data = await res.json();
        setRecommendations(data.recommendations || []);
        if (data.recommendations && data.recommendations.length > 0 && !selectedTrack) {
          setSelectedTrack(data.recommendations[0]);
        }
      }
    } catch (err) {
      console.error('Failed to load AI recommendations:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchRecommendations();
  }, [activeUserId, userProfile?.stats?.completed_titles]);

  if (isLoading && recommendations.length === 0) {
    return (
      <section className="space-y-3" aria-busy="true" aria-label="Loading recommendations">
        <div className="h-6 w-52 rounded bg-raised animate-pulse" />
        <div className="flex gap-3 overflow-hidden">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="shrink-0 w-[46%] sm:w-[200px] space-y-3 p-3">
              <div className="aspect-square rounded-lg bg-raised animate-pulse" />
              <div className="h-3.5 w-3/4 rounded bg-raised animate-pulse" />
              <div className="h-3 w-1/2 rounded bg-raised animate-pulse" />
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (recommendations.length === 0) return null;

  return (
    <Rail
      title="Recommended for you"
      subtitle="Based on your role, level and skill focus"
      index={index}
    >
      {recommendations.map((track) => (
        <TrackCard
          key={track.id}
          track={track}
          onOpenDetails={onOpenDetails}
          caption={`${track.match_pct}% match · ${track.duration_display}`}
        />
      ))}
    </Rail>
  );
};
