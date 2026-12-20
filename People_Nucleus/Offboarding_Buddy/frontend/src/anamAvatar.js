import { useCallback, useEffect, useRef, useState } from "react";
import { createClient, AnamEvent } from "@anam-ai/js-sdk";
import { api } from "./api.js";
import { speakable } from "./i18n.js";

/* Jazzmin — the Anam avatar who conducts the interview.
 *
 * She is "brainless" by design (the session token is minted with
 * llmId CUSTOMER_CLIENT_V1): Anam provides the face and the voice, while every
 * word comes from our own question engine via say(). Her own mic input is muted
 * because answers are captured by the Web Speech recogniser in ChatStage — two
 * things listening at once would double-transcribe the room.
 *
 * The interview must survive Anam being unreachable, so status goes to "failed"
 * rather than throwing, and ChatStage falls back to browser speech synthesis.
 */
export const AVATAR_VIDEO_ID = "anam-video";

export function useAnamAvatar({ enabled = true, language = "en" } = {}) {
  const [status, setStatus] = useState(enabled ? "connecting" : "idle");
  const [speaking, setSpeaking] = useState(false);
  const clientRef = useRef(null);
  const startedRef = useRef(false);
  // say() resolves when Jazzmin stops speaking, so callers can gate the mic on it.
  const pendingRef = useRef(null);
  const guardRef = useRef(null);
  const readyTimerRef = useRef(null);

  const settle = useCallback(() => {
    if (guardRef.current) {
      clearTimeout(guardRef.current);
      guardRef.current = null;
    }
    setSpeaking(false);
    const resolve = pendingRef.current;
    pendingRef.current = null;
    if (resolve) resolve();
  }, []);

  // The language of the current session (a restart can switch it; see restart()).
  const langRef = useRef(language);
  // Each connection gets a number; events from an older connection are ignored.
  const generationRef = useRef(0);

  const connect = useCallback(
    async lang => {
      const generation = ++generationRef.current;
      const stale = () => generation !== generationRef.current;
      langRef.current = lang;
      setStatus("connecting");
      try {
        // The voice is chosen by language, so connecting waits until it is picked.
        const { sessionToken } = await api.avatarToken(lang);
        if (stale()) return;

        const client = createClient(sessionToken, { disableInputAudio: true });
        clientRef.current = client;

        if (import.meta.env.DEV) {
          window.__anamEvents = [];
          Object.values(AnamEvent).forEach(name =>
            client.addListener(name, () => window.__anamEvents.push(name))
          );
        }

        client.addListener(AnamEvent.MESSAGE_STREAM_EVENT_RECEIVED, ev => {
          if (stale() || !ev || ev.role !== "persona") return;
          if (ev.endOfSpeech || ev.interrupted) settle();
        });
        client.addListener(AnamEvent.TALK_STREAM_INTERRUPTED, () => {
          if (!stale()) settle();
        });
        client.addListener(AnamEvent.CONNECTION_CLOSED, () => {
          if (stale()) return;
          settle();
          setStatus("failed");
        });

        /* talk() is sent over the WebRTC data channel, and DATA_CHANNEL_OPEN is the
           LAST event Anam emits — after SESSION_READY and after video is playing.
           Reporting ready any earlier makes the first talk() fail with
           "peer connection is null" and silently drops the opening question. */
        client.addListener(AnamEvent.DATA_CHANNEL_OPEN, () => {
          if (!stale()) setStatus("ready");
        });

        await client.streamToVideoElement(AVATAR_VIDEO_ID);
        if (stale()) return;
        // Belt and braces: the option above should already prevent capture.
        try {
          client.muteInputAudio();
        } catch (e) {
          /* older SDKs throw when there is no input stream — harmless */
        }

        // Don't strand the interview if the channel never opens.
        if (readyTimerRef.current) clearTimeout(readyTimerRef.current);
        readyTimerRef.current = setTimeout(() => {
          if (stale()) return;
          setStatus(s => (s === "ready" ? s : "failed"));
        }, 20000);
      } catch (e) {
        console.error("Anam avatar unavailable, falling back to speech synthesis:", e);
        if (!stale()) setStatus("failed");
      }
    },
    [settle]
  );

  useEffect(() => {
    if (!enabled || startedRef.current) return undefined;
    startedRef.current = true;
    // Switched on later (once a language is picked) she started as "idle"; the
    // welcome screen waits on "connecting" before greeting, so say so now.
    connect(language);

    return () => {
      generationRef.current++;
      if (readyTimerRef.current) clearTimeout(readyTimerRef.current);
      settle();
      const c = clientRef.current;
      clientRef.current = null;
      if (c) c.stopStreaming().catch(() => {});
    };
  }, [enabled, settle]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Speak `text` as Jazzmin. Resolves when she finishes (or the guard fires). */
  const say = useCallback(
    text => {
      const client = clientRef.current;
      const content = String(text || "").trim();
      if (!client || !content) return Promise.resolve(false);

      return new Promise(resolve => {
        pendingRef.current = () => resolve(true);
        setSpeaking(true);

        /* If the stream drops mid-sentence no endOfSpeech ever arrives, and on a
           voice-only screen that would leave the mic disabled forever. */
        const words = content.split(/\s+/).length;
        guardRef.current = setTimeout(settle, Math.min(6000 + words * 600, 40000));

        const failed = e => {
          console.error("Jazzmin talk() failed:", e);
          settle();
          resolve(false);
        };
        const lang = langRef.current;
        if (lang === "en") {
          client.talk(content).catch(failed);
          return;
        }
        /* Streamed with an explicit end of speech: plain talk() drops the last
           words of a line ending in Urdu punctuation (۔ ؟), as Anam's own
           transcripts showed in Phase 0. The voice also gets the spellings it
           pronounces right, which can differ from what is shown on screen. */
        try {
          client.createTalkMessageStream().streamMessageChunk(speakable(content, lang), true).catch(failed);
        } catch (e) {
          failed(e);
        }
      });
    },
    [settle]
  );

  /* Chrome will not autoplay a video element that carries audio until the page
     has had a real user gesture — the stream connects, the data channel opens,
     and the element still sits paused and black. So the video is mounted muted
     (which is allowed to autoplay) and this is called from the click that starts
     the interview, which is the gesture that lets her be heard. */
  const enableAudio = useCallback(async () => {
    const el = document.getElementById(AVATAR_VIDEO_ID);
    if (!el) return false;
    // Unmuted now, inside the click: if her stream attaches later, it plays with sound.
    el.muted = false;
    el.defaultMuted = false;
    el.volume = 1;
    /* Bounded on purpose. play() on an element with no stream never settles at all
       (it neither resolves nor rejects), and the welcome screen awaits this, so
       when the avatar can't connect (e.g. a firewall blocks Anam) the interview
       froze on "Connecting…" forever. With no stream there is nothing to start. */
    if (!el.srcObject && !el.currentSrc) return false;
    try {
      await Promise.race([
        el.play(),
        new Promise((_, reject) => setTimeout(() => reject(new Error("play() did not start within 3s")), 3000))
      ]);
      return true;
    } catch (e) {
      console.warn("could not start Jazzmin's audio:", e);
      return false;
    }
  }, []);

  /** End the stream for good (e.g. the session timed out). */
  const stop = useCallback(() => {
    if (readyTimerRef.current) clearTimeout(readyTimerRef.current);
    settle();
    const c = clientRef.current;
    clientRef.current = null;
    if (c) c.stopStreaming().catch(() => {});
    setStatus("idle");
  }, [settle]);

  /* A fresh session, e.g. for the off-boarding guide after the interview: the
     interview's <video> was unmounted with the closing screens, and its session
     may have ended. The old stream is closed first; the new one streams into the
     <video> that is on screen now. */
  const restart = useCallback(
    (lang = langRef.current) => {
      if (readyTimerRef.current) clearTimeout(readyTimerRef.current);
      settle();
      const c = clientRef.current;
      clientRef.current = null;
      if (c) c.stopStreaming().catch(() => {});
      startedRef.current = true;
      return connect(lang);
    },
    [connect, settle]
  );

  return { status, speaking, say, enableAudio, stop, restart, videoId: AVATAR_VIDEO_ID };
}
