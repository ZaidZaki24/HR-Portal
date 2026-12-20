import React, { useState } from 'react';
import { EditProfileModal } from './EditProfileModal';
import { useAudio } from '../context/AudioContext';
import {
  ShieldCheck,
  Award,
  CheckCircle,
  TrendingUp,
  Brain,
  Calendar,
  Lightbulb,
  Info,
  Edit3
} from 'lucide-react';

export const LearningDashboard = () => {
  const { userProfile } = useAudio();
  const [isEditOpen, setIsEditOpen] = useState(false);

  const user = userProfile?.user || {
    name: 'Ayesha Tariq',
    role: 'Senior Product Strategist, Digital Products',
    department: 'Digital & AI Transformation',
    email: 'ayesha.tariq@jazz.com.pk',
    avatar: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=256'
  };

  const defaultHoursByTrack = {
    'AI Fluency': 7.8,
    'Lead the Change': 3.2,
    'Digital Ecosystem and Customer': 1.6,
    'Me at My Best': 1.2
  };

  const rawStats = userProfile?.stats || {};
  const stats = {
    annual_target_hours: rawStats.annual_target_hours ?? 40.0,
    max_audio_cap_hours: rawStats.max_audio_cap_hours ?? rawStats.annual_hours_cap ?? 20.0,
    audio_hours_logged: rawStats.audio_hours_logged ?? 13.8,
    cap_percentage: rawStats.cap_percentage ?? 69.0,
    remaining_audio_hours: rawStats.remaining_audio_hours ?? 6.2,
    cap_reached: rawStats.cap_reached ?? false,
    completed_titles: rawStats.completed_titles ?? 2,
    verified_badges_count: rawStats.verified_badges_count ?? 2,
    monthly_active_days: rawStats.monthly_active_days ?? 9,
    ai_fluency_share_pct: rawStats.ai_fluency_share_pct ?? 58.2,
    ai_target_met: rawStats.ai_target_met ?? true,
    hours_by_track: rawStats.hours_by_track || defaultHoursByTrack,
    org_level: rawStats.org_level || userProfile?.user?.org_level || 'L2',
    department: rawStats.department || userProfile?.user?.department || 'Digital & AI Transformation'
  };

  const badges = userProfile?.badges || [];
  const recentNotes = userProfile?.recent_notes || [];

  const loggedHours = stats.audio_hours_logged;
  const maxCap = stats.max_audio_cap_hours; // 20h
  const annualTotal = stats.annual_target_hours; // 40h
  const pctOfCap = Math.min(100, (loggedHours / maxCap) * 100);
  const pctOfAnnualTotal = Math.min(100, (loggedHours / annualTotal) * 100);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-12 animate-in fade-in duration-300">
      
      {/* Profile Header (Stark, Editorial) */}
      <div className="border-b border-white/10 pb-8 flex flex-col md:flex-row md:items-end justify-between gap-6">
        <div className="flex items-center gap-5">
          <img
            src={user.avatar}
            alt={user.name}
            className="w-20 h-20 rounded-full object-cover ring-2 ring-accent"
          />
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-condensed font-bold uppercase tracking-widest text-accent">
                // ACTIVE CORPORATE LEARNER
              </span>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-white/10 text-white font-bold uppercase">
                Level: {stats.org_level}
              </span>
              <button
                onClick={() => setIsEditOpen(true)}
                className="flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/5 hover:bg-accent border border-white/10 hover:border-accent text-zinc-300 hover:text-on-accent text-[11px] font-mono transition-all cursor-pointer ml-1.5 shadow-sm"
                title="Edit name, role, department, or photo"
              >
                <Edit3 className="w-3 h-3 text-accent" />
                <span>Edit Profile</span>
              </button>
            </div>
            <h1 className="text-3xl sm:text-5xl font-heading text-white uppercase tracking-tight leading-none mt-1">
              {user.name}
            </h1>
            <p className="text-xs text-fg-muted uppercase font-condensed tracking-wider mt-1">
              {user.role} • {user.department}
            </p>
          </div>
        </div>

        {/* Quick Metrics */}
        <div className="flex items-center gap-6 font-condensed uppercase tracking-wider text-right">
          <div>
            <div className="text-[11px] text-fg-muted">Audio Credited</div>
            <div className="text-3xl font-heading text-accent leading-none">
              {loggedHours.toFixed(1)}h
            </div>
          </div>
          <div className="h-8 w-px bg-white/10"></div>
          <div>
            <div className="text-[11px] text-fg-muted">Finished Titles</div>
            <div className="text-3xl font-heading text-white leading-none">
              {stats.completed_titles}
            </div>
          </div>
          <div className="h-8 w-px bg-white/10"></div>
          <div>
            <div className="text-[11px] text-fg-muted">Verified Badges</div>
            <div className="text-3xl font-heading text-accent leading-none">
              {stats.verified_badges_count}
            </div>
          </div>
        </div>
      </div>

      {/* CORE REQUIREMENT: ANNUAL LEARNING CAP (50% GUARDRAIL) */}
      <div className="bg-panel p-6 sm:p-8 rounded-minimal space-y-6">
        
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <div className="text-[11px] font-condensed uppercase tracking-widest font-bold text-accent">
              // CREDITING RULE #4 COMPLIANCE
            </div>
            <h2 className="text-2xl sm:text-4xl font-heading text-white uppercase tracking-tight leading-none mt-1">
              ANNUAL AUDIO LEARNING CAP <span className="text-accent">(50% GUARDRAIL)</span>
            </h2>
            <p className="text-xs md:text-sm text-fg-muted max-w-2xl mt-1 leading-relaxed font-sans">
              Screen-free audio learning counts for at most <strong className="text-white">20.0 hours (50%)</strong> of your 40-hour annual corporate learning requirement to ensure conceptual listening pairs with deep hands-on skills training.
            </p>
          </div>

          <div className="text-left md:text-right font-condensed uppercase tracking-wider">
            <div className="text-3xl sm:text-4xl font-heading text-accent leading-none">
              {loggedHours.toFixed(1)} / {maxCap.toFixed(0)}h
            </div>
            <div className="text-xs text-fg-muted">
              {pctOfCap.toFixed(0)}% of Max Audio Cap Utilized
            </div>
          </div>
        </div>

        {/* Visual Progress Bar (Neon Pink) */}
        <div className="space-y-2">
          <div className="flex justify-between text-xs font-condensed uppercase tracking-wider text-fg-muted">
            <span>0 hrs</span>
            <span className="text-accent font-bold">50% Cap Marker (20.0 hrs)</span>
            <span className="text-white">Total Annual Target (40.0 hrs)</span>
          </div>

          <div className="relative h-4 w-full bg-white/10 rounded-full overflow-hidden flex items-center p-0.5">
            <div
              className="h-full rounded-full bg-accent transition-all duration-700 shadow-md"
              style={{ width: `${pctOfAnnualTotal}%` }}
            ></div>
            <div
              className="absolute top-0 bottom-0 w-0.5 bg-white z-20 pointer-events-none"
              style={{ left: '50%' }}
            ></div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 text-xs text-fg-muted">
            <div className="bg-white/[0.05] p-3 rounded-minimal">
              <span className="text-white font-condensed uppercase font-bold tracking-wider block mb-0.5">
                {(stats.remaining_audio_hours != null ? stats.remaining_audio_hours : 6.2).toFixed(1)} Audio Hours Remaining Before Cap
              </span>
              <span>You can credit up to {(stats.remaining_audio_hours != null ? stats.remaining_audio_hours : 6.2).toFixed(1)} more hours of screen-free audio this year.</span>
            </div>

            <div className="bg-white/[0.05] p-3 rounded-minimal">
              <span className="text-white font-condensed uppercase font-bold tracking-wider block mb-0.5">
                20.0 Hours Reserved: Hands-on Technical Labs
              </span>
              <span>The remaining 50% must be completed through technical sandbox workshops and team exercises.</span>
            </div>
          </div>
        </div>

      </div>

      {/* TRACK BREAKDOWN & BADGES */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
        
        {/* Hours by Track */}
        <div className="bg-panel p-6 sm:p-8 rounded-minimal space-y-5">
          <div className="flex items-center justify-between">
            <h3 className="font-heading text-2xl text-white uppercase tracking-wide">
              HOURS BY CORE TRACK
            </h3>
            <span className="text-xs font-condensed uppercase tracking-wider text-accent font-bold">
              AI Share: {stats.ai_fluency_share_pct}% (Target ≥30%)
            </span>
          </div>

          <div className="space-y-3">
            {[
              { name: 'AI Fluency', hours: (stats.hours_by_track && stats.hours_by_track['AI Fluency']) || 7.8, highlight: true },
              { name: 'Lead the Change', hours: (stats.hours_by_track && stats.hours_by_track['Lead the Change']) || 3.2 },
              { name: 'Digital Ecosystem and Customer', hours: (stats.hours_by_track && stats.hours_by_track['Digital Ecosystem and Customer']) || 1.6 },
              { name: 'Me at My Best', hours: (stats.hours_by_track && stats.hours_by_track['Me at My Best']) || 1.2 },
            ].map((item) => {
              const itemPct = Math.round((item.hours / loggedHours) * 100) || 0;
              return (
                <div key={item.name} className="space-y-1">
                  <div className="flex justify-between text-xs font-condensed uppercase tracking-wider text-zinc-300">
                    <span className="flex items-center gap-2">
                      <span>{item.name}</span>
                      {item.highlight && (
                        <span className="text-[11px] px-2 py-0.2 rounded-full bg-accent/20 text-accent font-bold">
                          Pilot Focus
                        </span>
                      )}
                    </span>
                    <span className="font-mono text-zinc-400">{item.hours.toFixed(1)}h ({itemPct}%)</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${item.highlight ? 'bg-accent' : 'bg-white/40'}`}
                      style={{ width: `${itemPct}%` }}
                    ></div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Badges Earned */}
        <div className="bg-panel p-6 sm:p-8 rounded-minimal space-y-5">
          <div className="flex items-center justify-between">
            <h3 className="font-heading text-2xl text-white uppercase tracking-wide">
              LEADERSHIP BADGES
            </h3>
            <span className="text-xs font-condensed uppercase tracking-wider text-zinc-400">
              {badges.filter(b => b.unlocked).length} UNLOCKED
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {badges.map((badge) => (
              <div
                key={badge.id}
                className={`p-3.5 rounded-minimal transition-all ${
                  badge.unlocked
                    ? 'bg-white/[0.06] border-l-2 border-accent'
                    : 'bg-white/[0.03] opacity-50'
                }`}
              >
                <div className="font-heading text-base text-white uppercase tracking-wide">
                  {badge.name}
                </div>
                <p className="text-[11px] text-fg-muted line-clamp-2 mt-1">
                  {badge.description}
                </p>
              </div>
            ))}
          </div>
        </div>

      </div>

      {/* MY TEMPO NOTES & "TRY MONDAY" ACTIONS */}
      <div className="bg-panel p-6 sm:p-8 rounded-minimal space-y-6">
        <div>
          <div className="text-[11px] font-condensed uppercase tracking-widest font-bold text-accent">
            // AUDITABLE CORPORATE RECORD
          </div>
          <h3 className="font-heading text-2xl sm:text-3xl text-white uppercase tracking-wide leading-none mt-1">
            MY TEMPO NOTES & "TRY MONDAY" COMMITMENTS
          </h3>
          <p className="text-xs text-fg-muted mt-1 font-sans">
            Personal reflections and behavioral micro-experiments logged during checkpoints to translate listening into practice.
          </p>
        </div>

        {recentNotes.length === 0 ? (
          <div className="py-8 text-center text-fg-muted text-xs font-condensed uppercase tracking-wider">
            No notes logged yet. Finish a title Checkpoint to record your first Try Monday action!
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {recentNotes.map((note, index) => (
              <div
                key={index}
                className="p-5 bg-white/[0.06] rounded-minimal border-l-2 border-accent space-y-3"
              >
                <div className="flex items-center justify-between border-b border-white/5 pb-2">
                  <div>
                    <h4 className="font-heading text-base text-white uppercase tracking-wide">
                      {note.track_title}
                    </h4>
                    {note.leader_name && (
                      <span className="text-[11px] text-accent font-condensed uppercase tracking-wider">
                        Recommended by {note.leader_name}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-zinc-500 font-mono">
                    {note.date}
                  </span>
                </div>

                <div>
                  <span className="text-[11px] uppercase font-condensed font-bold tracking-wider text-accent block mb-0.5">
                    Tempo Takeaway Note:
                  </span>
                  <p className="text-xs text-zinc-300 italic leading-relaxed">
                    "{note.tempo_note || note.tunedin_note}"
                  </p>
                </div>

                {note.try_monday_action && (
                  <div className="pt-2 border-t border-white/5 text-xs">
                    <span className="text-[11px] uppercase font-condensed font-bold tracking-wider text-white block mb-0.5">
                      Try Monday Commitment:
                    </span>
                    <p className="text-zinc-200">
                      {note.try_monday_action}
                    </p>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Edit Profile Modal */}
      <EditProfileModal isOpen={isEditOpen} onClose={() => setIsEditOpen(false)} />
    </div>
  );
};
