import React, { useEffect, useRef, useState } from 'react';
import { useAudio } from '../context/AudioContext';
import { Search, X, Upload, Gauge, ChevronDown, User, Camera, Home, Award, FileText, BarChart3, Sun, Moon, LogOut } from 'lucide-react';
import { useTheme } from './useTheme';

const MOBILE_NAV = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'leader_picks', label: 'Leader picks', icon: Award },
  { id: 'profile', label: 'Profile & goals', icon: User },
  { id: 'notes', label: 'Commitments', icon: FileText },
  { id: 'insights', label: 'My content', icon: BarChart3, executiveOnly: true }
];

const FALLBACK_AVATAR = 'https://images.unsplash.com/photo-1580489944761-15a19d654956?auto=format&fit=crop&q=80&w=256';

// Sticky top bar: search, admin upload, demo time-warp, theme and account menu.
export const TopBar = ({ searchQuery, setSearchQuery, searchInputRef, activeNav, setActiveNav, onEditProfile, isScrolled }) => {
  const {
    devSpeed,
    setDevSpeed,
    userProfile,
    activeUserId,
    activeUser,
    updateUserAvatar,
    signOut,
    setIsAdminUploadOpen
  } = useAudio();

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuRef = useRef(null);
  const avatarInputRef = useRef(null);

  useEffect(() => {
    if (!isMenuOpen) return undefined;
    const onPointer = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setIsMenuOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setIsMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [isMenuOpen]);

  const handleAvatarFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    updateUserAvatar(URL.createObjectURL(file));

    try {
      const formData = new FormData();
      formData.append('avatar_image', file);
      formData.append('user_id', activeUserId || 1);

      const res = await fetch('/api/user/upload-avatar', { method: 'POST', body: formData });
      if (res.ok) {
        const data = await res.json();
        updateUserAvatar(data.avatar_url);
      }
    } catch (err) {
      console.error('Avatar upload failed:', err);
    }
  };

  const avatar = activeUser?.avatar || userProfile?.user?.avatar || FALLBACK_AVATAR;
  const firstName = activeUser?.name ? activeUser.name.trim().split(' ')[0] : (activeUser?.displayName || 'Tazeen');
  const isWarp = devSpeed === 60;
  const { isLight, toggleTheme } = useTheme();
  const isExecutive = activeUser?.org_level === 'Executive';

  return (
    <header
      className={`sticky top-0 z-30 h-16 px-4 sm:px-6 flex items-center gap-3 transition-colors duration-200 ${
        isScrolled ? 'glass-strong' : 'bg-transparent'
      }`}
    >
      {/* Phone navigation (sidebar is hidden below md) */}
      <nav className="flex md:hidden items-center gap-1" aria-label="Main navigation">
        {MOBILE_NAV.filter((item) => !item.executiveOnly || isExecutive).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setActiveNav(id)}
            className={`press w-9 h-9 rounded-full flex items-center justify-center cursor-pointer ${
              activeNav === id ? 'bg-white/10 text-fg' : 'text-fg-muted'
            }`}
            aria-label={label}
            aria-current={activeNav === id ? 'page' : undefined}
          >
            <Icon className="w-[18px] h-[18px]" />
          </button>
        ))}
      </nav>

      {/* Search */}
      <div className="relative flex-1 min-w-0 max-w-md">
        <Search className="w-[18px] h-[18px] absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-muted pointer-events-none" />
        <input
          ref={searchInputRef}
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search titles, authors, leaders"
          className="w-full h-11 pl-11 pr-10 rounded-full bg-raised text-sm text-fg placeholder:text-fg-subtle outline-none ring-1 ring-transparent hover:bg-hover hover:ring-white/10 focus:ring-2 focus:ring-fg/80 transition-[background-color,box-shadow] duration-150 [&::-webkit-search-cancel-button]:hidden"
          aria-label="Search the catalogue"
        />
        {searchQuery ? (
          <button
            onClick={() => setSearchQuery('')}
            className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full text-fg-muted hover:text-fg flex items-center justify-center cursor-pointer"
            aria-label="Clear search"
          >
            <X className="w-4 h-4" />
          </button>
        ) : (
          <kbd className="hidden lg:flex absolute right-3 top-1/2 -translate-y-1/2 h-6 min-w-6 px-1.5 items-center justify-center rounded-md bg-white/[0.07] text-[11px] font-medium text-fg-subtle">
            /
          </kbd>
        )}
      </div>

      <div className="ml-auto flex items-center gap-2">
        {isExecutive && (
          <button
            onClick={() => setIsAdminUploadOpen(true)}
            className="press h-9 px-3.5 rounded-full bg-white/[0.07] hover:bg-white/[0.12] text-fg text-sm font-medium hidden sm:flex items-center gap-2 cursor-pointer"
            title="Upload a title (executives only)"
          >
            <Upload className="w-4 h-4" />
            <span className="hidden lg:inline">Upload</span>
          </button>
        )}

        <button
          onClick={() => setDevSpeed(isWarp ? 1 : 60)}
          className={`press h-9 px-3.5 rounded-full text-sm font-medium hidden sm:flex items-center gap-2 cursor-pointer ${
            isWarp ? 'bg-accent text-on-accent hover:bg-accent-press' : 'bg-white/[0.07] hover:bg-white/[0.12] text-fg'
          }`}
          title="Demo time-warp: credit listening at 60× speed"
          aria-pressed={isWarp}
        >
          <Gauge className="w-4 h-4" />
          <span className="tabular-nums">{isWarp ? '60×' : '1×'}</span>
        </button>

        <button
          onClick={toggleTheme}
          className="press w-9 h-9 rounded-full bg-white/[0.07] hover:bg-white/[0.12] text-fg flex items-center justify-center cursor-pointer"
          title={isLight ? 'Switch to dark mode' : 'Switch to light mode'}
          aria-label={isLight ? 'Switch to dark mode' : 'Switch to light mode'}
        >
          <span key={isLight ? 'sun' : 'moon'} className="animate-in fade-in zoom-in-95 flex">
            {isLight ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
          </span>
        </button>

        <div className="relative" ref={menuRef}>
          <button
            onClick={() => setIsMenuOpen((open) => !open)}
            className="press h-9 pl-1 pr-2.5 rounded-full bg-white/[0.07] hover:bg-white/[0.12] flex items-center gap-2 cursor-pointer"
            aria-haspopup="menu"
            aria-expanded={isMenuOpen}
            title="Account"
          >
            <img src={avatar} alt="" className="w-7 h-7 rounded-full object-cover" />
            <span className="hidden sm:flex flex-col text-left leading-tight">
              <span className="text-xs font-semibold text-fg">{firstName}</span>
              <span className="text-[11px] text-fg-muted">{activeUser?.org_level || 'Executive'}</span>
            </span>
            <ChevronDown className={`w-4 h-4 text-fg-muted transition-transform duration-200 ${isMenuOpen ? 'rotate-180' : ''}`} />
          </button>

          <input
            ref={avatarInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/*"
            className="hidden"
            onChange={handleAvatarFileChange}
          />

          {isMenuOpen && (
            <div
              role="menu"
              className="animate-in fade-in zoom-in-95 origin-top-right absolute right-0 top-full mt-2 w-72 rounded-xl glass-strong p-1.5 shadow-2xl shadow-black/60 ring-1 ring-white/[0.06] z-50"
            >
              <div className="flex items-center gap-3 p-2.5">
                <img src={avatar} alt="" className="w-10 h-10 rounded-full object-cover shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-fg truncate">{activeUser?.name}</p>
                  <p className="text-xs text-fg-muted truncate">{activeUser?.role}</p>
                  <p className="mt-1 eyebrow text-[10px] text-accent">{activeUser?.org_level}</p>
                </div>
              </div>

              <div className="my-1.5 h-px bg-white/[0.06]" />

              <button
                role="menuitem"
                onClick={() => {
                  onEditProfile();
                  setIsMenuOpen(false);
                }}
                className="w-full h-9 px-3 rounded-lg text-sm text-fg hover:bg-white/[0.06] flex items-center gap-2.5 cursor-pointer"
              >
                <User className="w-4 h-4 text-fg-muted" />
                Edit profile
              </button>
              <button
                role="menuitem"
                onClick={() => {
                  avatarInputRef.current?.click();
                  setIsMenuOpen(false);
                }}
                className="w-full h-9 px-3 rounded-lg text-sm text-fg hover:bg-white/[0.06] flex items-center gap-2.5 cursor-pointer"
              >
                <Camera className="w-4 h-4 text-fg-muted" />
                Change photo
              </button>

              <div className="my-1.5 h-px bg-white/[0.06]" />

              <button
                role="menuitem"
                onClick={() => {
                  setIsMenuOpen(false);
                  signOut();
                }}
                className="w-full h-9 px-3 rounded-lg text-sm text-fg hover:bg-white/[0.06] flex items-center gap-2.5 cursor-pointer"
              >
                <LogOut className="w-4 h-4 text-fg-muted" />
                Sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
