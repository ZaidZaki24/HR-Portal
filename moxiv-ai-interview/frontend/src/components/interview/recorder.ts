/**
 * Interview recording: capture the candidate's camera + mic for the whole
 * session and upload it in chunks, so the admin can watch the full interview
 * back on the report page.
 *
 * Chunked on purpose: each chunk is uploaded as soon as it's cut, so if the
 * tab crashes or the candidate kills the browser we still keep everything up
 * to that moment. All chunks come from one MediaRecorder stream, so the server
 * byte-concatenates them back into the original file.
 */
import { interviewApi } from "@/lib/api";

const CHUNK_MS = 5000;

// vp9 first, then vp8, then whatever the browser will give us.
function pickMime(): string {
  const candidates = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || "";
}

export type RecorderHandle = { stop: () => Promise<void>; parts: () => number };

export function startRecording(stream: MediaStream): RecorderHandle | null {
  if (typeof MediaRecorder === "undefined") {
    console.warn("MediaRecorder unsupported — no interview recording");
    return null;
  }

  const mimeType = pickMime();
  let rec: MediaRecorder;
  try {
    rec = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 800_000 } : undefined);
  } catch (e) {
    console.error("MediaRecorder init failed:", e);
    return null;
  }

  // Each recorder is its own segment: a candidate who reloads the page starts a
  // fresh stream (with its own header), stored and played back separately.
  const segment = Date.now();
  let part = 0;
  // Uploads are chained rather than fired in parallel: order is what makes the
  // concatenation valid.
  let chain: Promise<void> = Promise.resolve();

  // Every chunk is sent as WebM; the server checks both the type and the bytes.
  const type = mimeType || "video/webm";

  async function upload(blob: Blob, index: number) {
    const body = blob.type ? blob : new Blob([blob], { type });
    // A few retries: the server only accepts later chunks once a segment's
    // first chunk (with the WebM header) has arrived, so losing it to a network
    // blip would cost the whole segment.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await interviewApi.recordingChunk(segment, index, body);
        return;
      } catch (e: any) {
        if (e?.status && e.status !== 429 && e.status < 500) {
          console.error(`recording chunk ${index} refused:`, e);
          return;                                   // a 4xx won't change on retry
        }
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }
    }
    // Never let a dropped chunk interrupt the interview — a gap in the
    // recording is bad, a broken interview is far worse.
    console.error(`recording chunk ${index} failed after retries`);
  }

  rec.ondataavailable = (ev) => {
    if (!ev.data || ev.data.size === 0) return;
    const index = part++;
    chain = chain.then(() => upload(ev.data, index));
  };

  rec.start(CHUNK_MS);

  return {
    parts: () => part,
    stop: async () => {
      if (rec.state !== "inactive") {
        // requestData() flushes the final partial chunk before we stop.
        await new Promise<void>((resolve) => {
          rec.onstop = () => resolve();
          try { rec.requestData(); } catch {}
          rec.stop();
        });
      }
      await chain; // let the last uploads drain before we navigate away
    },
  };
}
