import React, { createContext, useContext, useState, useEffect, useRef } from 'react';

const AudioContext = createContext(null);

export const useAudio = () => {
  const context = useContext(AudioContext);
  if (!context) {
    throw new Error('useAudio must be used within an AudioProvider');
  }
  return context;
};

export const MOCK_PROFILES = [
  {
    id: 1,
    name: "Alyan Naqvi",
    displayName: "Alyan",
    role: "AI Engineer",
    org_level: "L1",
    department: "People & Organization",
    avatar: "/avatars/852b70d0_pfp.png",
    focus: "AI Foundations Focus"
  },
  {
    id: 2,
    name: "Waleed Khawar",
    displayName: "Waleed",
    role: "Manager - Applied AI Focus",
    org_level: "L4",
    department: "People & Organization",
    avatar: "/avatars/d980ed5b_wk.jfif",
    focus: "Applied AI Focus"
  },
  {
    id: 3,
    name: "Tazeen Shahid",
    displayName: "Tazeen",
    role: "Executive / Chief People Officer",
    org_level: "Executive",
    department: "People & Organization",
    avatar: "/avatars/14b3967d_taz.jfif",
    focus: "Strategic People Leadership Focus"
  }
];

const SESSION_KEY = 'tempo_session';

const readSessionUserId = () => {
  try {
    const raw = localStorage.getItem(SESSION_KEY) || sessionStorage.getItem(SESSION_KEY);
    const id = Number(raw);
    return raw && Number.isInteger(id) ? id : null;
  } catch {
    return null;
  }
};

const writeSessionUserId = (userId, remember) => {
  try {
    localStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(SESSION_KEY);
    if (userId != null) (remember ? localStorage : sessionStorage).setItem(SESSION_KEY, String(userId));
  } catch {
    // Storage blocked: the session lasts until the page reloads.
  }
};

// Mid-level grades (L2-L4) share the applied-AI manager track.
const isManagerLevel = (level) => level === 'L2' || level === 'L3' || level === 'L4';

export const mapDbUsersToProfiles = (users) => {
  if (!Array.isArray(users) || users.length === 0) return MOCK_PROFILES;
  return users.map(u => {
    const defaultFocus = u.org_level === 'Executive'
      ? 'Strategic Leadership Focus'
      : (isManagerLevel(u.org_level) ? 'Applied AI Focus' : 'AI Foundations Focus');
    
    const firstName = u.name ? u.name.trim().split(' ')[0] : 'User';

    return {
      id: u.id,
      name: u.name,
      displayName: firstName,
      role: u.role || (u.org_level === 'Executive' ? 'Executive / Director - Strategic Leadership Focus' : (isManagerLevel(u.org_level) ? 'Manager - Applied AI Focus' : 'Associate - AI Foundations Focus')),
      org_level: u.org_level || 'L1',
      department: u.department || 'Digital & AI Transformation',
      email: u.email,
      avatar: u.avatar || (u.org_level === 'Executive'
        ? "https://images.unsplash.com/photo-1580489944761-15a19d654956?auto=format&fit=crop&q=80&w=256"
        : (isManagerLevel(u.org_level)
          ? "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=256"
          : "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=256")),
      focus: defaultFocus
    };
  });
};

export const AudioProvider = ({ children }) => {
  const audioRef = useRef(new Audio());
  const [currentTrack, setCurrentTrack] = useState(null);
  const [selectedTrack, setSelectedTrack] = useState(null);
  const [volume, setVolumeState] = useState(0.85);
  const [isMuted, setIsMuted] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);

  // Active Demo User Profile Switcher (Dynamic from FastAPI backend)
  const [profilesList, setProfilesList] = useState(MOCK_PROFILES);
  // Signed-in persona: kept in localStorage ("keep me signed in") or sessionStorage (this tab only).
  const [sessionUserId, setSessionUserId] = useState(readSessionUserId);
  const [activeUserId, setActiveUserId] = useState(() => sessionUserId ?? 3);
  const [activeUser, setActiveUser] = useState(
    () => MOCK_PROFILES.find((p) => p.id === (sessionUserId ?? 3)) || MOCK_PROFILES[2]
  );
  
  // Dev Telemetry Speed Warp Multiplier (1x vs 60x Warp)
  // When 60x Warp is active: every 1 real-world second logs 1 minute (60s) of playback!
  const [devSpeed, setDevSpeed] = useState(1); 
  
  // Active Telemetry state & 30-Minute Auto-Pause Rule
  const [sessionActiveSeconds, setSessionActiveSeconds] = useState(0);
  const [sessionSimulatedSeconds, setSessionSimulatedSeconds] = useState(0);
  const [unverifiedPlaybackSeconds, setUnverifiedPlaybackSeconds] = useState(0);
  const [showAutoPauseModal, setShowAutoPauseModal] = useState(false);
  const [autoPauseCount, setAutoPauseCount] = useState(0);
  const [isCapReached, setIsCapReached] = useState(false);
  const [capWarningMessage, setCapWarningMessage] = useState('');
  
  // Modals & UI States
  const [checkpointModalTrack, setCheckpointModalTrack] = useState(null);
  const [isGymDriveMode, setIsGymDriveMode] = useState(false);
  const [isExpandedPlayer, setIsExpandedPlayer] = useState(false);
  const [isAdminUploadOpen, setIsAdminUploadOpen] = useState(false);
  
  // User Profile Cache & Refresh Trigger
  const [userProfile, setUserProfile] = useState(null);
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [isLoggingActive, setIsLoggingActive] = useState(false);

  // Personal Library & Favorites State
  const [favorites, setFavorites] = useState(() => {
    try {
      const saved = localStorage.getItem('tempo_favorites') || localStorage.getItem('tunedin_favorites');
      return saved ? JSON.parse(saved) : [1, 2];
    } catch {
      return [1, 2];
    }
  });

  const toggleFavorite = (trackId) => {
    setFavorites(prev => {
      const next = prev.includes(trackId)
        ? prev.filter(id => id !== trackId)
        : [...prev, trackId];
      try {
        localStorage.setItem('tempo_favorites', JSON.stringify(next));
      } catch (err) {
        console.error('Failed to save favorites to localStorage', err);
      }
      return next;
    });
  };

  const isFavorite = (trackId) => Array.isArray(favorites) && favorites.includes(trackId);

  // Fetch all users dynamically from FastAPI /api/users
  const fetchAllProfiles = async () => {
    try {
      const res = await fetch('/api/users');
      if (res.ok) {
        const users = await res.json();
        if (Array.isArray(users) && users.length > 0) {
          const mapped = mapDbUsersToProfiles(users);
          setProfilesList(mapped);

          // Update active user with real DB values
          setActiveUser(prev => {
            const currentId = prev?.id || activeUserId;
            const updated = mapped.find(m => m.id === currentId);
            return updated ? { ...prev, ...updated } : prev;
          });
          return mapped;
        }
      }
    } catch (err) {
      console.error('Failed to fetch users list:', err);
    }
    return profilesList;
  };

  useEffect(() => {
    fetchAllProfiles();
  }, []);

  // Load User Profile whenever activeUserId changes or refreshTrigger fires
  const refreshProfile = async (targetId = activeUserId) => {
    try {
      const updatedList = await fetchAllProfiles();
      const res = await fetch(`/api/user/profile?user_id=${targetId}`);
      if (res.ok) {
        const data = await res.json();
        setUserProfile(data);
        if (data.user) {
          const firstName = data.user.name ? data.user.name.trim().split(' ')[0] : 'User';
          const matchFromList = updatedList?.find(p => p.id === targetId);
          setActiveUser(prev => ({
            ...prev,
            ...data.user,
            displayName: firstName,
            focus: matchFromList?.focus || (data.user.org_level === 'Executive' ? 'Strategic Leadership Focus' : (prev?.focus || 'Applied AI Focus'))
          }));
        }
        if (data.stats) {
          const capHit = data.stats.audio_hours_logged >= (data.stats.annual_hours_cap || 20.0);
          setIsCapReached(capHit);
          if (capHit) {
            setCapWarningMessage("50% Audio Cap Reached — Compliance limit met.");
          } else {
            setCapWarningMessage("");
          }
        }
      }
    } catch (err) {
      console.error('Failed to fetch user profile:', err);
    }
  };

  useEffect(() => {
    refreshProfile(activeUserId);
  }, [activeUserId, refreshTrigger]);

  // Demo Profile Switcher Handler (selects from dynamic profilesList)
  const switchUserProfile = (newUserId) => {
    const found = profilesList.find(p => p.id === newUserId) || MOCK_PROFILES.find(p => p.id === newUserId);
    if (found) {
      setActiveUserId(newUserId);
      setActiveUser(found);
      setSessionActiveSeconds(0);
      setSessionSimulatedSeconds(0);
      setUnverifiedPlaybackSeconds(0);
    }
  };

  // Optimistic Avatar Update Handler
  const updateUserAvatar = (newAvatarUrl) => {
    setActiveUser(prev => ({ ...prev, avatar: newAvatarUrl }));
    setProfilesList(prev => prev.map(p => p.id === activeUserId ? { ...p, avatar: newAvatarUrl } : p));
    setUserProfile(prev => prev ? {
      ...prev,
      user: { ...prev.user, avatar: newAvatarUrl }
    } : prev);
  };

  // Audio element event listeners
  useEffect(() => {
    const audio = audioRef.current;

    const handleTimeUpdate = () => {
      setCurrentTime(audio.currentTime);
    };

    const handleLoadedMetadata = () => {
      setDuration(audio.duration || (currentTrack?.duration_seconds || 0));
    };

    const handleEnded = () => {
      setIsPlaying(false);
      // Track finished -> Automatically trigger Checkpoint modal!
      if (currentTrack) {
        setCheckpointModalTrack(currentTrack);
      }
    };

    const handlePlay = () => setIsPlaying(true);
    const handlePause = () => setIsPlaying(false);

    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('loadedmetadata', handleLoadedMetadata);
    audio.addEventListener('ended', handleEnded);
    audio.addEventListener('play', handlePlay);
    audio.addEventListener('pause', handlePause);

    return () => {
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
      audio.removeEventListener('ended', handleEnded);
      audio.removeEventListener('play', handlePlay);
      audio.removeEventListener('pause', handlePause);
    };
  }, [currentTrack]);

  // Volume & Mute Controls
  const setVolume = (val) => {
    const v = Math.max(0, Math.min(1, val));
    setVolumeState(v);
    if (audioRef.current) {
      audioRef.current.volume = v;
    }
    if (v > 0) setIsMuted(false);
  };

  const toggleMute = () => {
    if (isMuted) {
      if (audioRef.current) audioRef.current.volume = volume || 0.85;
      setIsMuted(false);
    } else {
      if (audioRef.current) audioRef.current.volume = 0;
      setIsMuted(true);
    }
  };

  // Play track function
  const playTrack = (track, startTime = 0) => {
    if (track) setSelectedTrack(track);
    if (!track) return;
    const audio = audioRef.current;
    
    if (currentTrack?.id !== track.id) {
      audio.src = track.audio_url;
      audio.playbackRate = playbackRate;
      setCurrentTrack(track);
      setCurrentTime(startTime);
      audio.currentTime = startTime;
    }
    
    audio.play().then(() => {
      setIsPlaying(true);
    }).catch(err => {
      console.warn('Audio play request failed or was interrupted:', err);
    });
  };

  // Play leader voice note (60 seconds)
  const playLeaderNote = (track) => {
    if (!track || !track.leader_voice_note_url) return;
    const noteTrack = {
      ...track,
      id: track.id + 1000,
      title: `${track.leader_name}’s 60s Recommendation`,
      subtitle: `Why I picked "${track.title}"`,
      audio_url: track.leader_voice_note_url,
      format: 'Leader Note',
      duration_seconds: 60
    };
    playTrack(noteTrack);
  };

  const pauseTrack = () => {
    audioRef.current.pause();
    setIsPlaying(false);
  };

  const signIn = (userId, remember = true) => {
    switchUserProfile(userId);
    writeSessionUserId(userId, remember);
    setSessionUserId(userId);
  };

  const signOut = () => {
    pauseTrack();
    setCurrentTrack(null);
    setIsGymDriveMode(false);
    setIsExpandedPlayer(false);
    setIsAdminUploadOpen(false);
    writeSessionUserId(null);
    setSessionUserId(null);
  };

  const togglePlay = () => {
    if (isPlaying) {
      pauseTrack();
    } else if (currentTrack) {
      audioRef.current.play().then(() => setIsPlaying(true));
    }
  };

  const seek = (time) => {
    if (audioRef.current) {
      audioRef.current.currentTime = time;
      setCurrentTime(time);
    }
  };

  const skip = (seconds) => {
    if (audioRef.current) {
      const nextTime = Math.max(0, Math.min(duration, audioRef.current.currentTime + seconds));
      seek(nextTime);
    }
  };

  const changePlaybackRate = (rate) => {
    setPlaybackRate(rate);
    if (audioRef.current) {
      audioRef.current.playbackRate = rate;
    }
  };

  // ==============================================================================
  // TASK 2: TIME-WARP TELEMETRY ACCELERATOR & 30-MIN AUTO-PAUSE GATE
  // ==============================================================================
  // Runs every 1 second when active playback is running
  useEffect(() => {
    if (!isPlaying || !currentTrack) {
      setIsLoggingActive(false);
      return;
    }

    setIsLoggingActive(true);

    const interval = setInterval(() => {
      const realDelta = 1; // 1 real-world second
      const simulatedDelta = realDelta * devSpeed; // if 60x Warp: 60 simulated seconds (1 minute)!

      setSessionActiveSeconds(prev => prev + realDelta);
      setSessionSimulatedSeconds(prev => prev + simulatedDelta);

      // Auto-pause gate: 30 minutes = 1800 simulated seconds of continuous unverified playback
      setUnverifiedPlaybackSeconds(prev => {
        const nextUnverified = prev + simulatedDelta;
        const THRESHOLD = 1800; // 30 minutes in simulated seconds

        if (nextUnverified >= THRESHOLD) {
          // Pause audio player immediately and launch "Still Listening?" auto-pause modal
          pauseTrack();
          setShowAutoPauseModal(true);
          setAutoPauseCount(c => c + 1);
          return 0; // reset unverified counter until user clicks "Keep Listening"
        }
        return nextUnverified;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [isPlaying, currentTrack, devSpeed]);

  // Periodic heartbeat sync to backend
  // When 60x Warp is active: every 1 real-world second logs 1 minute (60.0s) to POST /api/telemetry/heartbeat!
  useEffect(() => {
    if (!isPlaying || !currentTrack) return;

    // In 60x Warp: interval is 1 real-world second, chunk is 60.0s
    // In normal 1x: interval is 15 seconds, chunk is 15.0s
    const isWarp = devSpeed === 60;
    const intervalMs = isWarp ? 1000 : 15000;
    const activeChunkSecs = isWarp ? 60.0 : 15.0;

    const heartbeatInterval = setInterval(async () => {
      try {
        const rawId = currentTrack.id > 1000 ? currentTrack.id - 1000 : currentTrack.id;
        const payload = {
          user_id: activeUserId,
          track_id: rawId,
          active_seconds: activeChunkSecs,
          speed_multiplier: devSpeed,
          current_position: audioRef.current?.currentTime || 0
        };

        const res = await fetch('/api/telemetry/heartbeat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        if (res.ok) {
          const data = await res.json();
          const capMet = data.cap_reached || data.total_hours_logged >= (data.annual_hours_cap || 20.0);
          setIsCapReached(capMet);
          if (capMet) {
            setCapWarningMessage("50% Audio Cap Reached — Compliance limit met.");
          }

          setUserProfile(prev => prev ? {
            ...prev,
            stats: {
              ...prev.stats,
              audio_hours_logged: data.total_hours_logged,
              annual_hours_cap: data.annual_hours_cap,
              cap_percentage: data.cap_percentage,
              cap_reached: capMet
            }
          } : prev);
        }
      } catch (err) {
        console.error('Failed to log telemetry heartbeat:', err);
      }
    }, intervalMs);

    return () => clearInterval(heartbeatInterval);
  }, [isPlaying, currentTrack, devSpeed, activeUserId]);

  // Handler when user clicks "Keep Listening" in AutoPauseModal
  const resumeFromAutoPause = () => {
    setShowAutoPauseModal(false);
    setUnverifiedPlaybackSeconds(0);
    if (currentTrack) {
      audioRef.current.play().then(() => setIsPlaying(true));
    }
  };

  // Dev Trigger: Instant auto-pause test for demo
  const triggerInstantAutoPauseTest = () => {
    pauseTrack();
    setShowAutoPauseModal(true);
    setAutoPauseCount(c => c + 1);
  };

  return (
    <AudioContext.Provider
      value={{
        currentTrack,
        selectedTrack,
        setSelectedTrack,
        volume,
        setVolume,
        isMuted,
        toggleMute,
        isPlaying,
        currentTime,
        duration,
        playbackRate,
        
        // Demo Profile Switcher
        activeUserId,
        activeUser,
        mockProfiles: profilesList,
        profilesList,
        switchUserProfile,
        updateUserAvatar,

        // Sign-in
        isAuthenticated: sessionUserId != null,
        signIn,
        signOut,

        // Time-Warp Telemetry Accelerator & 50% Cap
        devSpeed,
        setDevSpeed,
        sessionActiveSeconds,
        sessionSimulatedSeconds,
        unverifiedPlaybackSeconds,
        showAutoPauseModal,
        setShowAutoPauseModal,
        autoPauseCount,
        isCapReached,
        capWarningMessage,

        // Modals & Navigation
        checkpointModalTrack,
        setCheckpointModalTrack,
        isGymDriveMode,
        setIsGymDriveMode,
        isExpandedPlayer,
        setIsExpandedPlayer,
        isAdminUploadOpen,
        setIsAdminUploadOpen,

        // Data & Actions
        userProfile,
        refreshProfile: () => setRefreshTrigger(t => t + 1),
        playTrack,
        playLeaderNote,
        pauseTrack,
        togglePlay,
        seek,
        skip,
        changePlaybackRate,
        resumeFromAutoPause,
        triggerInstantAutoPauseTest,
        isLoggingActive,
        favorites,
        toggleFavorite,
        isFavorite
      }}
    >
      {children}
    </AudioContext.Provider>
  );
};
