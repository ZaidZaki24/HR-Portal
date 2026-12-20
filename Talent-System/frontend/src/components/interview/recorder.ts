/**
 * Interview recording: capture the candidate's camera + mic for the whole
 * session and ship it to S3 in chunks, so the recruiter can watch the full
 * interview back in the evaluation tab.
 *
 * Chunked on purpose: each chunk is PUT to a presigned URL as soon as it's
 * cut, so if the tab crashes or the candidate kills the browser we still keep
 * everything up to that moment. All chunks come from one MediaRecorder stream,
 * so the worker byte-concatenates them back into the original file.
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

export function startRecording(interviewId: string, stream: MediaStream): RecorderHandle | null {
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

  let part = 0;
  // Uploads are chained rather than fired in parallel: S3 would happily take
  // them out of order, and order is what makes the concatenation valid.
  let chain: Promise<void> = Promise.resolve();

  async function upload(blob: Blob, index: number) {
    try {
      const r: any = await interviewApi.recordingUrl(interviewId, index);
      const res = await fetch(r.url, {
        method: "PUT",
        headers: { "Content-Type": "video/webm" },
        body: blob,
      });
      if (!res.ok) throw new Error(`S3 PUT ${res.status}`);
    } catch (e) {
      // Never let a dropped chunk interrupt the interview — a gap in the
      // recording is bad, a broken interview is far worse.
      console.error(`recording chunk ${index} failed:`, e);
    }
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
