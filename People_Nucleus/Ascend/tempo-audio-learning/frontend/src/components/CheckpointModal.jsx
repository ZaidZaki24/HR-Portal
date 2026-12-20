import React, { useState, useEffect } from 'react';
import { useAudio } from '../context/AudioContext';
import {
  CheckCircle2,
  AlertCircle,
  FileText,
  Send,
  Award,
  BookOpen,
  ArrowRight,
  Sparkles,
  Trophy,
  X
} from 'lucide-react';

export const CheckpointModal = ({ track, onClose, onCompleted }) => {
  const [questions, setQuestions] = useState([]);
  const [selectedAnswers, setSelectedAnswers] = useState({});
  const [tunedInNote, setTunedInNote] = useState('');
  const [tryMondayAction, setTryMondayAction] = useState('');
  
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showAnimation, setShowAnimation] = useState(false);
  const [result, setResult] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');

  const { activeUserId, refreshProfile } = useAudio();

  useEffect(() => {
    if (!track) return;

    const fetchQuestions = async () => {
      try {
        setIsLoading(true);
        const res = await fetch(`/api/checkpoint/${track.id}`);
        if (res.ok) {
          const data = await res.json();
          setQuestions(data.questions || []);
        } else {
          setQuestions([
            {
              id: 1,
              question: `What is the core conceptual thesis of "${track.title}"?`,
              options: [
                "Treating AI as a cognitive partner with human in the loop",
                "Completely automating decision making without supervision",
                "Avoiding generative tools due to compliance risk",
                "Relying solely on traditional search engines"
              ],
              correct_index: 0
            },
            {
              id: 2,
              question: "How should enterprise leaders apply this insight starting Monday?",
              options: [
                "Run small weekly micro-experiments before scaling",
                "Wait for annual enterprise license reviews",
                "Delegate all strategic analysis to junior interns",
                "Ban external collaboration software"
              ],
              correct_index: 0
            },
            {
              id: 3,
              question: "What metric protects organizational agility and psychological safety?",
              options: [
                "High-velocity learning loops and transparent post-mortems",
                "Zero risk tolerance and penalty-based audits",
                "Siloed communication across business units",
                "Decreasing continuous listening time"
              ],
              correct_index: 0
            }
          ]);
        }
      } catch (err) {
        console.error('Failed to load questions:', err);
      } finally {
        setIsLoading(false);
      }
    };

    fetchQuestions();
  }, [track]);

  const handleSelectAnswer = (qIndex, optionIndex) => {
    setSelectedAnswers(prev => ({
      ...prev,
      [qIndex]: optionIndex
    }));
  };

  const isFormComplete =
    questions.length > 0 &&
    Object.keys(selectedAnswers).length === questions.length &&
    tunedInNote.trim().length > 5;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isFormComplete) return;

    setIsSubmitting(true);
    setErrorMessage('');

    try {
      const answersList = questions.map((_, idx) => selectedAnswers[idx] ?? -1);
      const payload = {
        user_id: activeUserId || 1,
        track_id: track.id,
        answers: answersList,
        tempo_note: tunedInNote.trim(),
        tunedin_note: tunedInNote.trim(),
        try_monday_action: tryMondayAction.trim() || tunedInNote.trim()
      };

      const res = await fetch('/api/checkpoint/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        throw new Error('Failed to submit checkpoint');
      }

      const data = await res.json();
      
      // Trigger Completion Celebration Micro-Animation!
      setShowAnimation(true);
      setTimeout(() => {
        setResult(data);
        setShowAnimation(false);
        refreshProfile();
        if (onCompleted) onCompleted(data);
      }, 1400);

    } catch (err) {
      console.error('Checkpoint submission error:', err);
      setErrorMessage('Could not record your checkpoint. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!track) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 light:bg-black/35 backdrop-blur-md animate-in fade-in duration-200">
      
      <div className="relative w-full max-w-2xl bg-ground border border-white/10 rounded-2xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        
        {/* Header Bar */}
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between bg-zinc-900/60">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-accent flex items-center justify-center text-on-accent shadow-lg">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[11px] font-mono uppercase tracking-widest text-accent font-semibold">
                // POST-PLAYBACK VERIFICATION GATE
              </div>
              <h3 className="text-base font-heading text-white uppercase tracking-tight">
                Checkpoint: {track.title}
              </h3>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-6 custom-scrollbar">
          
          {/* Micro-Animation Overlay during verification */}
          {showAnimation && (
            <div className="py-16 text-center space-y-4 animate-in zoom-in-95 duration-300">
              <div className="relative w-24 h-24 mx-auto flex items-center justify-center">
                <div className="absolute inset-0 rounded-full bg-accent/30" />
                <div className="relative w-20 h-20 rounded-full bg-accent text-on-accent flex items-center justify-center shadow-2xl animate-in fade-in zoom-in-95">
                  <Trophy className="w-10 h-10" />
                </div>
              </div>
              <div className="space-y-1">
                <span className="text-xs font-mono uppercase tracking-widest text-accent font-bold">
                  ⚡ Verifying Comprehension & Locking Credits...
                </span>
                <h4 className="text-2xl font-heading text-white uppercase">
                  +15 Active Minutes Officially Credited to LMS!
                </h4>
              </div>
            </div>
          )}

          {!showAnimation && result ? (
            /* VERIFIED SUCCESS SCREEN */
            <div className="text-center py-6 space-y-6">
              <div className="w-16 h-16 rounded-full bg-accent text-on-accent flex items-center justify-center mx-auto shadow-xl">
                <CheckCircle2 className="w-8 h-8" />
              </div>

              <div>
                <div className="text-[11px] font-mono font-bold uppercase tracking-widest text-accent">
                  // AUDITABLE CORPORATE RECORD VERIFIED
                </div>
                <h3 className="text-3xl font-heading text-white uppercase tracking-tight leading-none mt-1">
                  CREDIT CLAIMED & VERIFIED
                </h3>
                <p className="text-xs sm:text-sm text-zinc-400 max-w-md mx-auto mt-2">
                  You scored <span className="text-white font-bold">{result.score}/{result.total}</span>. Your active learning minutes and behavioral commitments have officially unlocked in your corporate transcript.
                </p>
              </div>

              <div className="bg-zinc-900/80 p-5 text-left max-w-lg mx-auto space-y-3 rounded-xl border-l-2 border-accent">
                <div>
                  <span className="text-[11px] font-mono font-bold text-accent uppercase tracking-wider block mb-1">
                    Your TunedIn Takeaway Note:
                  </span>
                  <p className="text-xs text-zinc-300 italic">
                    "{result.tempo_note || result.tunedin_note}"
                  </p>
                </div>

                {result.try_monday_action && (
                  <div className="pt-2 border-t border-white/5">
                    <span className="text-[11px] font-mono font-bold text-white uppercase tracking-wider block mb-1">
                      Your "Try Monday" Commitment:
                    </span>
                    <p className="text-xs text-zinc-200">
                      {result.try_monday_action}
                    </p>
                  </div>
                )}
              </div>

              <button
                onClick={onClose}
                className="px-8 py-3 rounded-full bg-accent hover:bg-accent-press text-on-accent text-xs font-semibold uppercase tracking-wider shadow-xl transition-transform active:scale-95 cursor-pointer"
              >
                Return to Catalogue
              </button>
            </div>
          ) : !showAnimation ? (
            /* QUIZ & TUNEDIN NOTE FORM */
            <form onSubmit={handleSubmit} className="space-y-6">
              
              {errorMessage && (
                <div className="p-3 rounded-lg bg-red-950/60 border border-red-500/30 text-red-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {isLoading ? (
                <div className="py-12 text-center text-zinc-400 text-xs font-mono uppercase tracking-wider">
                  <div className="w-6 h-6 border-2 border-accent border-t-transparent rounded-full animate-spin mx-auto mb-3" />
                  Curating Checkpoint Questions...
                </div>
              ) : (
                <>
                  {/* 3 Interactive Questions */}
                  <div className="space-y-4">
                    <div className="text-xs font-mono font-bold uppercase tracking-widest text-accent flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>PART 1: 3-QUESTION COMPREHENSION CHECKPOINT</span>
                    </div>

                    {questions.map((q, qIndex) => (
                      <div
                        key={q.id || qIndex}
                        className="p-4 bg-zinc-900/60 rounded-xl space-y-2.5 border border-white/5"
                      >
                        <div className="text-xs sm:text-sm font-semibold text-white flex items-start gap-2.5">
                          <span className="w-5 h-5 rounded-full bg-white/10 text-accent text-xs font-mono font-bold flex items-center justify-center shrink-0 mt-0.5">
                            {qIndex + 1}
                          </span>
                          <span>{q.question}</span>
                        </div>

                        <div className="grid grid-cols-1 gap-1.5 pt-1">
                          {q.options.map((opt, optIndex) => {
                            const isSelected = selectedAnswers[qIndex] === optIndex;
                            return (
                              <button
                                type="button"
                                key={optIndex}
                                onClick={() => handleSelectAnswer(qIndex, optIndex)}
                                className={`p-2.5 rounded-lg text-xs sm:text-sm text-left transition-all flex items-start gap-2.5 cursor-pointer ${
                                  isSelected
                                    ? 'bg-accent text-on-accent font-medium shadow-md'
                                    : 'bg-white/[0.05] text-zinc-300 hover:bg-white/[0.1] hover:text-white'
                                }`}
                              >
                                <span className={`w-4 h-4 rounded-full border flex items-center justify-center text-[11px] shrink-0 mt-0.5 ${
                                  isSelected ? 'border-on-accent bg-on-accent text-accent font-bold' : 'border-zinc-600'
                                }`}>
                                  {String.fromCharCode(65 + optIndex)}
                                </span>
                                <span>{opt}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* TunedIn Note & Try Monday Commitment */}
                  <div className="space-y-3 pt-4 border-t border-white/10">
                    <div className="text-xs font-mono font-bold uppercase tracking-widest text-accent">
                      PART 2: TUNEDIN NOTE & TRY MONDAY COMMITMENT
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-zinc-300 mb-1">
                        TunedIn Note: Log your 1 takeaway or 'Try Monday' commitment *
                      </label>
                      <textarea
                        rows={3}
                        value={tunedInNote}
                        onChange={(e) => {
                          setTunedInNote(e.target.value);
                          setTryMondayAction(e.target.value);
                        }}
                        placeholder="e.g. Starting Monday, I will replace open-ended prompt queries with structured XML delimiters in our team's AI workflows..."
                        className="w-full p-3 bg-zinc-900 border border-white/10 text-white text-xs sm:text-sm rounded-xl focus:outline-none focus:border-accent placeholder:text-zinc-600"
                        required
                      />
                      <span className="text-[11px] text-zinc-500 font-mono mt-1 block">
                        This note is permanently recorded in your auditable Jazz corporate transcript.
                      </span>
                    </div>
                  </div>

                  {/* Submit & Claim Credit Button */}
                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={!isFormComplete || isSubmitting}
                      className={`w-full py-3.5 rounded-full text-xs font-semibold uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        isFormComplete && !isSubmitting
                          ? 'bg-accent hover:bg-accent-press text-on-accent shadow-xl active:scale-98'
                          : 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
                      }`}
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        {isSubmitting ? 'Evaluating Comprehension...' : 'Submit & Claim Credit'}
                      </span>
                    </button>

                    <p className="text-[11px] text-zinc-500 text-center mt-2 font-mono">
                      Awards the <span className="text-accent font-bold">Verified Listened</span> badge & unlocks auditable hours.
                    </p>
                  </div>
                </>
              )}

            </form>
          ) : null}

        </div>

      </div>

    </div>
  );
};
