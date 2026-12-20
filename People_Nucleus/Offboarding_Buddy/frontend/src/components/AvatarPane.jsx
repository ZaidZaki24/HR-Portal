import React, { useEffect, useRef, useState } from "react";
import { AVATAR_VIDEO_ID } from "../anamAvatar.js";
import { useLanguage } from "../i18n.js";
// A still from her own Anam video, same framing, so the live stream takes over seamlessly.
import portrait from "../assets/jazzmin-portrait.jpg";

/**
 * Jazzmin's pane — full-bleed video, never circular, never unmounted.
 *
 * Mounted once by App and alive across the greeting and the whole interview: the
 * Anam SDK attaches its WebRTC stream to the <video> by id, so unmounting it
 * between stages would drop her mid-sentence. The pane's width is animated by
 * the shell around it, not by re-rendering this.
 *
 * Two things here are load-bearing:
 *  - The element starts MUTED. Chrome refuses to autoplay video with audio
 *    before a user gesture, and a refused play() leaves a black rectangle with
 *    a perfectly healthy "connected" status behind it. WelcomeStage unmutes on
 *    the click that starts the interview.
 *  - We track whether frames are actually painting rather than trusting the
 *    connection status, so a stream that connects but never renders shows her
 *    monogram instead of a black void.
 *
 * Until her video paints she is shown as a still portrait: on the language
 * picker (where she can't connect yet, because her voice depends on the
 * language) and while she joins. Only a failed connection shows the monogram.
 */
export default function AvatarPane({ status, speaking }) {
  const ref = useRef(null);
  const { lang, t } = useLanguage();
  const [painting, setPainting] = useState(false);

  useEffect(() => {
    const v = ref.current;
    if (!v) return undefined;

    // Set imperatively so React never re-asserts muted after we unmute.
    v.muted = true;
    v.defaultMuted = true;
    v.play().catch(() => {});

    const check = () => {
      if (v.videoWidth > 0 && v.readyState >= 2) setPainting(true);
    };
    check();
    v.addEventListener("playing", check);
    v.addEventListener("loadeddata", check);
    v.addEventListener("resize", check);
    // The SDK swaps in the track after the element mounts and fires nothing we
    // can rely on, so poll briefly as well.
    const poll = setInterval(check, 400);

    return () => {
      clearInterval(poll);
      v.removeEventListener("playing", check);
      v.removeEventListener("loadeddata", check);
      v.removeEventListener("resize", check);
    };
  }, []);

  return (
    <div className={`av is-${status}${speaking ? " is-speaking" : ""}`}>
      {status !== "failed" && (
        <img src={portrait} alt="" aria-hidden="true" className={`av-video av-portrait${painting ? " is-hidden" : ""}`} />
      )}
      <video ref={ref} id={AVATAR_VIDEO_ID} className="av-video" autoPlay playsInline />

      {!painting && status === "connecting" && (
        <p
          className="absolute left-1/2 top-6 z-[6] -translate-x-1/2 whitespace-nowrap rounded-full border border-white/15 bg-[#2b0a2f]/70 px-3.5 py-1.5 text-xs font-medium text-white/85 shadow-pop backdrop-blur-xl"
          lang={lang}
          dir={t.dir}
        >
          {t.avatarJoining}
        </p>
      )}

      {!painting && status === "failed" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-gradient-to-br from-[#3a0a3a] to-[#14051a] px-6 text-center">
          <div
            className="jw-btn flex h-24 w-24 items-center justify-center rounded-full text-4xl font-bold"
            aria-hidden="true"
          >
            J
          </div>
          <p className="max-w-xs text-sm font-medium text-white/70" lang={lang} dir={t.dir}>
            {t.avatarVoiceOnly}
          </p>
        </div>
      )}

      <span className="av-grade" aria-hidden="true" />
      <span className="av-scrim" aria-hidden="true" />

    </div>
  );
}
