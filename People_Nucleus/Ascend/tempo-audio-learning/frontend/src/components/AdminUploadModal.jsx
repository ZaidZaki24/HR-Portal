import { useAudio } from '../context/AudioContext';
import React, { useState, useRef } from 'react';
import {
  Upload,
  Music,
  Image as ImageIcon,
  X,
  CheckCircle2,
  AlertCircle,
  FileAudio,
  Sparkles,
  Layers
} from 'lucide-react';

export const AdminUploadModal = ({ isOpen, onClose, onTrackUploaded }) => {
  const { activeUserId } = useAudio();
  const [audioFile, setAudioFile] = useState(null);
  const [coverFile, setCoverFile] = useState(null);
  const [coverPreview, setCoverPreview] = useState(null);
  
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [author, setAuthor] = useState('');
  const [category, setCategory] = useState('AI Fluency');
  const [format, setFormat] = useState('Tempo Short');
  const [targetLevelMin, setTargetLevelMin] = useState('L1');
  const [targetLevelMax, setTargetLevelMax] = useState('Executive');
  const [skillTags, setSkillTags] = useState('');
  const [description, setDescription] = useState('');
  
  const [isUploading, setIsUploading] = useState(false);
  const [uploadSuccess, setUploadSuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const audioInputRef = useRef(null);
  const coverInputRef = useRef(null);

  if (!isOpen) return null;

  const handleCoverSelect = (file) => {
    if (!file) return;
    setCoverFile(file);
    const reader = new FileReader();
    reader.onload = (e) => setCoverPreview(e.target.result);
    reader.readAsDataURL(file);
  };

  const handleAudioSelect = (file) => {
    if (!file) return;
    setAudioFile(file);
    if (!title) {
      // Auto-populate title from filename without extension
      const baseName = file.name.replace(/\.[^/.]+$/, "").replace(/[_-]/g, " ");
      setTitle(baseName.charAt(0).toUpperCase() + baseName.slice(1));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!audioFile || !coverFile || !title.trim() || !description.trim()) {
      setErrorMessage('Please provide both audio file, cover artwork, title, and description.');
      return;
    }

    setIsUploading(true);
    setErrorMessage('');

    try {
      const formData = new FormData();
      formData.append('audio_file', audioFile);
      formData.append('cover_image', coverFile);
      formData.append('title', title.trim());
      formData.append('subtitle', subtitle.trim() || 'Executive Audio Briefing');
      formData.append('author', author.trim() || 'Enterprise Leadership Contributor');
      formData.append('track_category', category);
      formData.append('format', format);
      formData.append('target_level_min', targetLevelMin);
      formData.append('target_level_max', targetLevelMax);
      formData.append('description', description.trim());
      
      const tagsArray = skillTags.split(',').map(s => s.trim()).filter(Boolean);
      formData.append('skill_tags', JSON.stringify(tagsArray));
      formData.append('user_id', activeUserId);

      const res = await fetch('/api/admin/upload-track', {
        method: 'POST',
        body: formData
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.detail || 'Upload failed');
      }

      const data = await res.json();
      setUploadSuccess(true);
      if (onTrackUploaded) {
        onTrackUploaded(data.track);
      }
      setTimeout(() => {
        onClose();
        setUploadSuccess(false);
        setAudioFile(null);
        setCoverFile(null);
        setCoverPreview(null);
        setTitle('');
        setDescription('');
      }, 1500);
    } catch (err) {
      console.error('Upload error:', err);
      setErrorMessage(err.message || 'Failed to upload track');
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 light:bg-black/35 backdrop-blur-md animate-in fade-in duration-200">
      
      <div className="relative w-full max-w-2xl bg-zinc-950 border border-white/10 rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between bg-zinc-900/60">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-accent flex items-center justify-center text-on-accent shadow-lg">
              <Upload className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-heading text-white uppercase tracking-tight">
                Publish Audiobook / Short to Catalogue
              </h3>
              <p className="text-[11px] text-zinc-400 font-mono">
                Admin Media Upload & Level Configuration Subsystem
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Form Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 custom-scrollbar">
          
          {uploadSuccess ? (
            <div className="py-12 text-center space-y-3">
              <div className="w-16 h-16 rounded-full bg-accent/20 text-accent flex items-center justify-center mx-auto animate-in fade-in zoom-in-95">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <h4 className="text-xl font-heading text-white uppercase">Upload Successful!</h4>
              <p className="text-xs text-zinc-400">
                Track has been registered in the database, saved to disk, and published to the catalogue.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              
              {errorMessage && (
                <div className="p-3 rounded-lg bg-red-950/60 border border-red-500/30 text-red-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {/* Drag & Drop Dual Zones: Audio & Artwork Banner */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                
                {/* Audio Upload Dropzone */}
                <div
                  onClick={() => audioInputRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (e.dataTransfer.files?.[0]) handleAudioSelect(e.dataTransfer.files[0]);
                  }}
                  className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-all flex flex-col items-center justify-center gap-2 min-h-[140px] ${
                    audioFile
                      ? 'border-accent bg-accent/5'
                      : 'border-white/15 hover:border-white/30 bg-zinc-900/40'
                  }`}
                >
                  <input
                    ref={audioInputRef}
                    type="file"
                    accept="audio/mp3,audio/m4a,audio/*"
                    className="hidden"
                    onChange={(e) => handleAudioSelect(e.target.files?.[0])}
                  />

                  {audioFile ? (
                    <>
                      <FileAudio className="w-8 h-8 text-accent" />
                      <div className="text-xs font-semibold text-white truncate max-w-[200px]">
                        {audioFile.name}
                      </div>
                      <span className="text-[11px] text-zinc-400 font-mono">
                        {(audioFile.size / (1024 * 1024)).toFixed(2)} MB • Audio Ready
                      </span>
                    </>
                  ) : (
                    <>
                      <Music className="w-8 h-8 text-zinc-400" />
                      <div className="text-xs font-medium text-zinc-200">
                        Drag & drop audio track
                      </div>
                      <span className="text-[11px] text-zinc-500 font-mono">
                        Supports MP3, M4A audio formats
                      </span>
                    </>
                  )}
                </div>

                {/* Cover Banner Upload Dropzone */}
                <div
                  onClick={() => coverInputRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (e.dataTransfer.files?.[0]) handleCoverSelect(e.dataTransfer.files[0]);
                  }}
                  className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-all flex flex-col items-center justify-center gap-2 min-h-[140px] relative overflow-hidden ${
                    coverFile
                      ? 'border-accent bg-accent/5'
                      : 'border-white/15 hover:border-white/30 bg-zinc-900/40'
                  }`}
                >
                  <input
                    ref={coverInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/*"
                    className="hidden"
                    onChange={(e) => handleCoverSelect(e.target.files?.[0])}
                  />

                  {coverPreview ? (
                    <div className="flex items-center gap-3">
                      <img
                        src={coverPreview}
                        alt="Cover preview"
                        className="w-16 h-16 rounded-lg object-cover border border-white/20 shadow-md"
                      />
                      <div className="text-left">
                        <div className="text-xs font-semibold text-white truncate max-w-[140px]">
                          {coverFile?.name}
                        </div>
                        <span className="text-[11px] text-accent font-mono">
                          Cover Artwork Ready
                        </span>
                      </div>
                    </div>
                  ) : (
                    <>
                      <ImageIcon className="w-8 h-8 text-zinc-400" />
                      <div className="text-xs font-medium text-zinc-200">
                        Drag & drop artwork banner
                      </div>
                      <span className="text-[11px] text-zinc-500 font-mono">
                        PNG, JPG, or WebP (1:1 recommended)
                      </span>
                    </>
                  )}
                </div>

              </div>

              {/* Title & Subtitle */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-wider text-zinc-400 mb-1">
                    Track Title *
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Generative AI Architecture"
                    className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-accent"
                    required
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-wider text-zinc-400 mb-1">
                    Subtitle / Tagline
                  </label>
                  <input
                    type="text"
                    value={subtitle}
                    onChange={(e) => setSubtitle(e.target.value)}
                    placeholder="e.g. Designing resilient enterprise pipelines"
                    className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-accent"
                  />
                </div>
              </div>

              {/* Category, Format, & Author */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-wider text-zinc-400 mb-1">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-xs text-white focus:outline-none focus:border-accent"
                  >
                    <option value="AI Fluency">AI Fluency</option>
                    <option value="Lead the Change">Lead the Change</option>
                    <option value="Digital Ecosystem and Customer">Digital Ecosystem & Customer</option>
                    <option value="Me at My Best">Me at My Best</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-wider text-zinc-400 mb-1">
                    Format
                  </label>
                  <select
                    value={format}
                    onChange={(e) => setFormat(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-xs text-white focus:outline-none focus:border-accent"
                  >
                    <option value="Tempo Short">Tempo Short (10-15m)</option>
                    <option value="Full Audiobook">Full Audiobook</option>
                    <option value="Leader Note">Leader Note</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-wider text-zinc-400 mb-1">
                    Author / Speaker
                  </label>
                  <input
                    type="text"
                    value={author}
                    onChange={(e) => setAuthor(e.target.value)}
                    placeholder="e.g. Ethan Mollick"
                    className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-accent"
                  />
                </div>
              </div>

              {/* Target Level Min & Max (AI Recommendation Engine gating) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-zinc-900/60 rounded-xl border border-white/5">
                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-wider text-zinc-400 mb-1 flex items-center gap-1">
                    <Layers className="w-3 h-3 text-accent" />
                    Target Org Level (Min)
                  </label>
                  <select
                    value={targetLevelMin}
                    onChange={(e) => setTargetLevelMin(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg bg-zinc-900 border border-white/10 text-xs text-white focus:outline-none focus:border-accent"
                  >
                    <option value="L1">L1 (Associate)</option>
                    <option value="L2">L2 (Manager)</option>
                    <option value="L3">L3 (Director)</option>
                    <option value="L4">L4</option>
                    <option value="Executive">Executive</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-mono uppercase tracking-wider text-zinc-400 mb-1 flex items-center gap-1">
                    <Layers className="w-3 h-3 text-accent" />
                    Target Org Level (Max)
                  </label>
                  <select
                    value={targetLevelMax}
                    onChange={(e) => setTargetLevelMax(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg bg-zinc-900 border border-white/10 text-xs text-white focus:outline-none focus:border-accent"
                  >
                    <option value="L1">L1 (Associate)</option>
                    <option value="L2">L2 (Manager)</option>
                    <option value="L3">L3 (Director)</option>
                    <option value="L4">L4</option>
                    <option value="Executive">Executive</option>
                  </select>
                </div>
              </div>

              {/* Skill Tags */}
              <div>
                <label className="block text-[11px] font-mono uppercase tracking-wider text-zinc-400 mb-1 flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-accent" />
                  Skill Tags (Comma-separated for Cosine Vectorization)
                </label>
                <input
                  type="text"
                  value={skillTags}
                  onChange={(e) => setSkillTags(e.target.value)}
                  placeholder="e.g. Prompt Engineering, LLM Collaboration, AI Fluency, Strategy"
                  className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-accent"
                />
              </div>

              {/* Description */}
              <div>
                <label className="block text-[11px] font-mono uppercase tracking-wider text-zinc-400 mb-1">
                  Executive Overview / Description *
                </label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Key corporate context, what problem this solves, and why Jazz leaders must listen..."
                  className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-accent"
                  required
                />
              </div>

              {/* Submit CTA */}
              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isUploading}
                  className="w-full py-3 rounded-full bg-accent hover:bg-accent-press text-on-accent text-xs font-semibold uppercase tracking-wider transition-all shadow-lg flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isUploading ? (
                    <>
                      <div className="w-4 h-4 border-2 border-on-accent border-t-transparent rounded-full animate-spin" />
                      <span>Uploading & Processing Media...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-4 h-4" />
                      <span>Publish to Corporate Catalogue</span>
                    </>
                  )}
                </button>
              </div>

            </form>
          )}

        </div>

      </div>

    </div>
  );
};
