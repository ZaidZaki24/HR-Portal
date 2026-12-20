import React, { useState, useEffect, useRef } from 'react';
import { useAudio } from '../context/AudioContext';
import {
  User,
  Mail,
  Briefcase,
  Building,
  Camera,
  X,
  CheckCircle2,
  AlertCircle,
  Save,
  Clock
} from 'lucide-react';

export const EditProfileModal = ({ isOpen, onClose }) => {
  const { userProfile, activeUserId, refreshProfile, updateUserAvatar } = useAudio();

  const user = userProfile?.user || {};

  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [department, setDepartment] = useState('');
  const [email, setEmail] = useState('');
  const [avatar, setAvatar] = useState('');
  const [annualTargetHours, setAnnualTargetHours] = useState(40.0);
  
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const photoInputRef = useRef(null);

  useEffect(() => {
    if (userProfile?.user) {
      setName(userProfile.user.name || '');
      setRole(userProfile.user.role || '');
      setDepartment(userProfile.user.department || '');
      setEmail(userProfile.user.email || '');
      setAvatar(userProfile.user.avatar || '');
      setAnnualTargetHours(userProfile.user.annual_target_hours || 40.0);
    }
  }, [userProfile, isOpen]);

  if (!isOpen) return null;

  const handlePhotoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Optimistic local preview
    const previewUrl = URL.createObjectURL(file);
    setAvatar(previewUrl);

    try {
      setIsUploadingPhoto(true);
      const formData = new FormData();
      formData.append('avatar_image', file);
      formData.append('user_id', activeUserId || 1);

      const res = await fetch('/api/user/upload-avatar', {
        method: 'POST',
        body: formData
      });

      if (res.ok) {
        const data = await res.json();
        setAvatar(data.avatar_url);
        updateUserAvatar(data.avatar_url);
      }
    } catch (err) {
      console.error('Photo upload failed:', err);
      setErrorMessage('Failed to upload image.');
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorMessage('Name cannot be empty.');
      return;
    }

    setIsSaving(true);
    setErrorMessage('');
    setSuccessMessage('');

    try {
      const payload = {
        user_id: activeUserId || 1,
        name: name.trim(),
        role: role.trim(),
        department: department.trim(),
        email: email.trim(),
        avatar: avatar,
        annual_target_hours: parseFloat(annualTargetHours) || 40.0
      };

      const res = await fetch('/api/user/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        throw new Error('Failed to update profile');
      }

      setSuccessMessage('Profile updated successfully!');
      refreshProfile();
      setTimeout(() => {
        onClose();
        setSuccessMessage('');
      }, 1200);

    } catch (err) {
      console.error('Profile update error:', err);
      setErrorMessage(err.message || 'Error updating profile');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 light:bg-black/35 backdrop-blur-md animate-in fade-in duration-200">
      
      <div className="relative w-full max-w-lg bg-ground border border-white/10 rounded-2xl shadow-2xl overflow-hidden flex flex-col">
        
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between bg-zinc-900/60">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-accent flex items-center justify-center text-on-accent shadow-lg">
              <User className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-heading text-white uppercase tracking-tight">
                Edit Corporate Profile
              </h3>
              <p className="text-[11px] text-zinc-400 font-mono">
                Update personal details, photo, and learning goals
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSave} className="p-6 space-y-5 overflow-y-auto max-h-[80vh] custom-scrollbar">
          
          {successMessage && (
            <div className="p-3 rounded-lg bg-emerald-950/60 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>{successMessage}</span>
            </div>
          )}

          {errorMessage && (
            <div className="p-3 rounded-lg bg-red-950/60 border border-red-500/30 text-red-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Avatar Photo Edit */}
          <div className="flex items-center gap-4 p-3.5 bg-zinc-900/60 rounded-xl border border-white/5">
            <div className="relative group shrink-0">
              <img
                src={avatar || "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=256"}
                alt={name}
                className="w-16 h-16 rounded-full object-cover ring-2 ring-accent"
              />
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                className="absolute inset-0 bg-black/60 rounded-full opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity cursor-pointer"
                title="Change Photo"
              >
                <Camera className="w-5 h-5 text-on-media" />
              </button>
            </div>

            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handlePhotoUpload}
            />

            <div className="flex-1 min-w-0">
              <span className="text-xs font-semibold text-white block">Profile Photo</span>
              <p className="text-[11px] text-zinc-400 mb-2">
                Click photo or upload new corporate headshot
              </p>
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                disabled={isUploadingPhoto}
                className="px-3 py-1 rounded-full bg-white/10 hover:bg-white/20 text-xs text-zinc-200 font-mono transition-colors cursor-pointer"
              >
                {isUploadingPhoto ? 'Uploading...' : 'Choose File'}
              </button>
            </div>
          </div>

          {/* Full Name */}
          <div>
            <label className="block text-xs font-mono uppercase tracking-wider text-zinc-300 font-bold mb-1 flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-accent" />
              Full Name *
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-accent"
              required
            />
          </div>

          {/* Job Role / Title */}
          <div>
            <label className="block text-xs font-mono uppercase tracking-wider text-zinc-300 font-bold mb-1 flex items-center gap-1.5">
              <Briefcase className="w-3.5 h-3.5 text-accent" />
              Corporate Role / Job Title
            </label>
            <input
              type="text"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="e.g. Senior Product Strategist, Digital Products"
              className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-accent"
            />
          </div>

          {/* Department */}
          <div>
            <label className="block text-xs font-mono uppercase tracking-wider text-zinc-300 font-bold mb-1 flex items-center gap-1.5">
              <Building className="w-3.5 h-3.5 text-accent" />
              Department
            </label>
            <input
              type="text"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              placeholder="e.g. Digital & AI Transformation"
              className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-accent"
            />
          </div>

          {/* Corporate Email */}
          <div>
            <label className="block text-xs font-mono uppercase tracking-wider text-zinc-300 font-bold mb-1 flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5 text-accent" />
              Email Address
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="e.g. name@jazz.com.pk"
              className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-accent"
            />
          </div>

          {/* Annual Target Hours */}
          <div>
            <label className="block text-xs font-mono uppercase tracking-wider text-zinc-300 font-bold mb-1 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-accent" />
              Annual Corporate Target Hours (50% max audio cap applies)
            </label>
            <input
              type="number"
              step="1"
              min="10"
              max="100"
              value={annualTargetHours}
              onChange={(e) => setAnnualTargetHours(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-accent"
            />
            <span className="text-[11px] text-zinc-500 font-mono mt-1 block">
              Audio learning is capped at 50% ({(parseFloat(annualTargetHours || 40) * 0.5).toFixed(0)} hours) to guarantee 50% hands-on lab compliance.
            </span>
          </div>

          {/* Submit Button */}
          <div className="pt-2">
            <button
              type="submit"
              disabled={isSaving}
              className="w-full py-3 rounded-full bg-accent hover:bg-accent-press text-on-accent text-xs font-semibold uppercase tracking-wider transition-all shadow-lg flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{isSaving ? 'Saving Changes...' : 'Save Profile Changes'}</span>
            </button>
          </div>

        </form>

      </div>

    </div>
  );
};
