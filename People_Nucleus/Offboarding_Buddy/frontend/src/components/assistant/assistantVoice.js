import { useCallback, useEffect, useRef, useState } from "react";
import { createClient, AnamEvent } from "@anam-ai/js-sdk";
import { api } from "../../api.js";

/* Jazzmin's voice in the console: an Anam session (English voice) whose face is never shown. The
   video element stays mounted but invisible; her audio track is copied to an <audio>
   element that plays it, and every click on the assistant "unlocks" (browsers only let sound start from
   a click, and her stream arrives a few seconds after the click that opened her).
   Started when the panel opens and stopped when it closes, so Anam minutes are only
   used while someone is talking to her. If Anam can't connect she answers in text
   only; there is no robotic browser voice. */
export const ASSISTANT_VIDEO_ID = "assistant-voice";
export const ASSISTANT_AUDIO_ID = "assistant-voice-audio";

export function useAssistantVoice(token) {
  const [status, setStatus] = useState("off"); // off | connecting | ready | failed
  const [speaking, setSpeaking] = useState(false);
  const [blocked, setBlocked] = useState(false); // the browser refused to play her sound
  const statusRef = useRef("off");
  const clientRef = useRef(null);
  const pendingRef = useRef(null);
  const guardRef = useRef(null);
  // a level meter on her voice, so the orb can move with what she says
  const meterRef = useRef({ ctx: null, an: null, buf: null, trackId: null });
  const setStat = s => {
    statusRef.current = s;
    setStatus(s);
  };

  const settle = useCallback(() => {
    if (guardRef.current) clearTimeout(guardRef.current);
    guardRef.current = null;
    setSpeaking(false);
    const r = pendingRef.current;
    pendingRef.current = null;
    if (r) r();
  }, []);

  /** Lets her sound play. Call from a click; harmless to call often. */
  const unlock = useCallback(() => {
    const v = document.getElementById(ASSISTANT_VIDEO_ID);
    const a = document.getElementById(ASSISTANT_AUDIO_ID);
    /* Anam streams sound and picture to the (hidden) video element. Her audio track
       is copied to the <audio> element, which plays it, so a browser pausing the
       invisible video can't silence her; the video itself stays muted. */
    if (v && v.srcObject && a) {
      const track = v.srcObject.getAudioTracks()[0];
      const current = a.srcObject && a.srcObject.getAudioTracks()[0];
      if (track && (!current || current.id !== track.id)) a.srcObject = new MediaStream([track]);
      const m = meterRef.current;
      if (track && m.trackId !== track.id) {
        try {
          const Ctx = window.AudioContext || window.webkitAudioContext;
          m.ctx = m.ctx || new Ctx();
          m.an = m.ctx.createAnalyser();
          m.an.fftSize = 512;
          m.buf = new Uint8Array(m.an.fftSize);
          // measured only: not connected to the speakers, the <audio> element plays her
          m.ctx.createMediaStreamSource(new MediaStream([track])).connect(m.an);
          m.trackId = track.id;
        } catch (e) {
          m.an = null;
        }
      }
    }
    if (meterRef.current.ctx && meterRef.current.ctx.state === "suspended") meterRef.current.ctx.resume().catch(() => {});
    if (v) {
      v.muted = true;
      if (v.srcObject && v.paused) v.play().catch(() => {});
    }
    if (a) {
      a.muted = false;
      a.volume = 1;
      if (a.srcObject && a.paused) a.play().then(() => setBlocked(false)).catch(() => setBlocked(true));
    }
  }, []);

  /** How loud her voice is right now, 0..1 (read every animation frame by the orb). */
  const outLevel = useCallback(() => {
    const m = meterRef.current;
    if (!m.an) return 0;
    m.an.getByteTimeDomainData(m.buf);
    let sum = 0;
    for (let i = 0; i < m.buf.length; i++) sum += ((m.buf[i] - 128) / 128) ** 2;
    return Math.min(1, Math.sqrt(sum / m.buf.length) * 5);
  }, []);

  const stop = useCallback(() => {
    settle();
    const m = meterRef.current;
    if (m.ctx) m.ctx.close().catch(() => {});
    meterRef.current = { ctx: null, an: null, buf: null, trackId: null };
    const c = clientRef.current;
    clientRef.current = null;
    if (c) c.stopStreaming().catch(() => {});
    setStat("off");
  }, [settle]);

  /** Connect; call from a click. */
  const start = useCallback(async () => {
    if (clientRef.current || !token) return;
    setStat("connecting");
    unlock();
    try {
      const { sessionToken } = await api.assistantVoiceToken(token);
      const client = createClient(sessionToken, { disableInputAudio: true });
      clientRef.current = client;
      client.addListener(AnamEvent.MESSAGE_STREAM_EVENT_RECEIVED, ev => {
        if (ev && ev.role === "persona" && (ev.endOfSpeech || ev.interrupted)) settle();
      });
      client.addListener(AnamEvent.TALK_STREAM_INTERRUPTED, settle);
      client.addListener(AnamEvent.CONNECTION_CLOSED, () => {
        settle();
        if (clientRef.current === client) {
          clientRef.current = null;
          setStat("failed");
        }
      });
      client.addListener(AnamEvent.DATA_CHANNEL_OPEN, () => {
        setStat("ready");
        unlock();
      });
      client.addListener(AnamEvent.AUDIO_STREAM_STARTED, unlock);
      client.addListener(AnamEvent.VIDEO_PLAY_STARTED, unlock);
      await client.streamToVideoElement(ASSISTANT_VIDEO_ID);
      try {
        client.muteInputAudio();
      } catch (e) {
        /* no input stream: fine */
      }
      unlock();
      setTimeout(() => statusRef.current === "connecting" && setStat("failed"), 20000);
    } catch (e) {
      console.warn("Jazzmin's voice is unavailable; answering in text:", e);
      clientRef.current = null;
      setStat("failed");
    }
  }, [token, settle, unlock]);

  /* Speak a line; resolves when she's done (or right away without a voice). Reads the
     live status (not the one from when the question was asked) and, if her voice is
     still connecting, waits up to 10 s for it: an answer that arrived while she was
     connecting used to be shown but never spoken. */
  const say = useCallback(
    async text => {
      const content = String(text || "").trim();
      if (!content) return false;
      for (let waited = 0; statusRef.current === "connecting" && waited < 10000; waited += 200) await new Promise(r => setTimeout(r, 200));
      const client = clientRef.current;
      if (!client || statusRef.current !== "ready") return false;
      unlock();
      settle();
      return new Promise(resolve => {
        pendingRef.current = () => resolve(true);
        setSpeaking(true);
        guardRef.current = setTimeout(settle, Math.min(5000 + content.split(/\s+/).length * 550, 40000));
        client.talk(content).catch(() => settle());
      });
    },
    [settle, unlock]
  );

  /** Stop talking now (e.g. the user starts speaking). */
  const interrupt = useCallback(() => {
    const c = clientRef.current;
    if (c && c.interruptPersona) {
      try {
        c.interruptPersona();
      } catch (e) {
        /* older SDKs */
      }
    }
    settle();
  }, [settle]);

  useEffect(() => () => stop(), [stop]);
  return { status, speaking, blocked, start, stop, say, interrupt, unlock, outLevel };
}

/* Tap to talk, tap again to stop (or it stops itself after 30 s): the recording
   goes to the backend, which returns the words (Groq Whisper). */
export function useRecorder(token) {
  const [state, setState] = useState("idle"); // idle | recording | transcribing
  const [level, setLevel] = useState(0); // 0..1, how loud the microphone is right now
  const recRef = useRef(null);
  const meterRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const doneRef = useRef(null);

  const finish = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    const rec = recRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
  }, []);

  const begin = useCallback(
    async onText => {
      doneRef.current = onText;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || "";
        const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
        chunksRef.current = [];
        rec.ondataavailable = e => e.data && e.data.size && chunksRef.current.push(e.data);
        rec.onstop = async () => {
          if (meterRef.current) meterRef.current();
          meterRef.current = null;
          setLevel(0);
          stream.getTracks().forEach(t => t.stop());
          const blob = new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" });
          recRef.current = null;
          if (blob.size < 2000) {
            setState("idle");
            return;
          }
          setState("transcribing");
          try {
            const { text } = await api.assistantTranscribe(token, blob);
            if (text && doneRef.current) doneRef.current(text);
          } catch (e) {
            if (doneRef.current) doneRef.current(null, e.message);
          } finally {
            setState("idle");
          }
        };
        recRef.current = rec;
        // a light level meter (Web Audio), so the waveform moves with the voice
        try {
          const Ctx = window.AudioContext || window.webkitAudioContext;
          const ctx = new Ctx();
          const an = ctx.createAnalyser();
          an.fftSize = 512;
          ctx.createMediaStreamSource(stream).connect(an);
          const buf = new Uint8Array(an.fftSize);
          let raf = 0;
          const tick = () => {
            an.getByteTimeDomainData(buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i++) sum += ((buf[i] - 128) / 128) ** 2;
            setLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4));
            raf = requestAnimationFrame(tick);
          };
          tick();
          meterRef.current = () => {
            cancelAnimationFrame(raf);
            ctx.close().catch(() => {});
          };
        } catch (e) {
          /* no meter: the waveform animates on its own */
        }
        rec.start();
        setState("recording");
        timerRef.current = setTimeout(finish, 30000);
      } catch (e) {
        setState("idle");
        if (doneRef.current) doneRef.current(null, "The microphone isn't available. You can type instead.");
      }
    },
    [token, finish]
  );

  return { state, level, begin, finish };
}
