/**
 * How far has the laptop turned? Estimated from the camera image alone.
 *
 * A laptop has no orientation sensor the browser can read, so rotation is
 * measured the way panorama and image-stabilisation software does it: when
 * the camera turns, the whole scene slides sideways across the frame. Every
 * camera frame is shrunk to 128×64, and PHASE CORRELATION finds how far it
 * slid since the previous frame; that shift, times the camera's field of
 * view, is the angle turned. Summing gives the total.
 *
 * Why phase correlation (and every frame): people turn a laptop in quick
 * jerks with pauses, which blurs the image and moves it a long way per frame.
 * The first version compared a 1-D edge profile ten times a second and lost
 * almost all of a real turn — in a simulated office it measured 13–51° for a
 * true 360°. Phase correlation looks at the whole 2-D picture, ignores
 * brightness changes (auto-exposure swings as the camera passes a window) and
 * copes with blur and repeating patterns like wall panelling; on the same
 * simulation it measured 336–412° across slow, normal and fast turning.
 *
 * Both axes are tracked, in the CANDIDATE'S terms: "right" is towards the
 * candidate's right-hand side (the laptop camera faces them, so that is the
 * camera's own left), and "up" is the camera tilting to look upwards.
 *
 * It measures TURNING specifically: a hand waved in front of a still camera
 * changes the picture but doesn't slide the background (~0.5°). The field of
 * view differs a little between webcams, so angles are approximate; the full
 * circle is also confirmed by the view returning to where it started.
 */

const PW = 128;           // analysis size (powers of two for the FFT)
const PH = 64;
const PSR_MIN = 5;        // below this the shift is not trusted
const MIN_SHIFT = 0.25;   // px — smaller is sensor noise
const START_EVERY = 5;    // compare with the starting view every Nth frame

export type ScanSample = {
  /** Turn since the previous frame towards the candidate's right, degrees (negative = left). */
  rightDeg: number;
  /** Tilt since the previous frame, degrees (positive = camera looking further up). */
  upDeg: number;
  /** Whether this frame's shift could be measured (sharp enough, textured enough). */
  measurable: boolean;
  /** 0-255 average brightness, for a "too dark" hint. */
  brightness: number;
  /** How similar the view is to the starting view (peak-to-sidelobe ratio); null when not checked this frame. */
  startMatch: number | null;
};

// ── FFT (radix-2, in place) ──────────────────────────────────────────────────
function fft1(re: Float64Array, im: Float64Array, inverse: boolean) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

type Spectrum = { re: Float64Array; im: Float64Array };
const rowRe = new Float64Array(PW), rowIm = new Float64Array(PW);
const colRe = new Float64Array(PH), colIm = new Float64Array(PH);

function fft2(re: Float64Array, im: Float64Array, inverse: boolean) {
  for (let y = 0; y < PH; y++) {
    const o = y * PW;
    rowRe.set(re.subarray(o, o + PW)); rowIm.set(im.subarray(o, o + PW));
    fft1(rowRe, rowIm, inverse);
    re.set(rowRe, o); im.set(rowIm, o);
  }
  for (let x = 0; x < PW; x++) {
    for (let y = 0; y < PH; y++) { colRe[y] = re[y * PW + x]; colIm[y] = im[y * PW + x]; }
    fft1(colRe, colIm, inverse);
    for (let y = 0; y < PH; y++) { re[y * PW + x] = colRe[y]; im[y * PW + x] = colIm[y]; }
  }
}

// Hann window (kills the edge seams the FFT would otherwise "see") and a
// gentle low-pass on the cross-spectrum (camera noise lives at high frequency).
const WINDOW = new Float64Array(PW * PH);
const LOWPASS = new Float64Array(PW * PH);
for (let y = 0; y < PH; y++) {
  const wy = 0.5 - 0.5 * Math.cos((2 * Math.PI * y) / (PH - 1));
  const fy = (y <= PH / 2 ? y : y - PH) / PH;
  for (let x = 0; x < PW; x++) {
    const wx = 0.5 - 0.5 * Math.cos((2 * Math.PI * x) / (PW - 1));
    const fx = (x <= PW / 2 ? x : x - PW) / PW;
    WINDOW[y * PW + x] = wx * wy;
    LOWPASS[y * PW + x] = Math.exp(-((fx / 0.18) ** 2 + (fy / 0.18) ** 2));
  }
}

/** Where `b` moved relative to `a`: sub-pixel x shift, and how sure (PSR). */
function phaseCorrelate(a: Spectrum, b: Spectrum) {
  const n = PW * PH;
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    // a * conj(b), normalised to unit magnitude (pure phase), low-passed
    const r = a.re[i] * b.re[i] + a.im[i] * b.im[i];
    const q = a.im[i] * b.re[i] - a.re[i] * b.im[i];
    const mag = Math.hypot(r, q) + 1e-9;
    re[i] = (r / mag) * LOWPASS[i];
    im[i] = (q / mag) * LOWPASS[i];
  }
  fft2(re, im, true);
  let k = 0;
  for (let i = 1; i < n; i++) if (re[i] > re[k]) k = i;
  const py = Math.floor(k / PW), px = k % PW;
  // sub-pixel refinement on each axis (parabola through the peak and its neighbours)
  const c = re[k];
  const parab = (l: number, r: number) => {
    const den = l - 2 * c + r;
    return Math.abs(den) > 1e-12 ? (0.5 * (l - r)) / den : 0;
  };
  const subX = parab(re[py * PW + ((px - 1 + PW) % PW)], re[py * PW + ((px + 1) % PW)]);
  const subY = parab(re[((py - 1 + PH) % PH) * PW + px], re[((py + 1) % PH) * PW + px]);
  // peak-to-sidelobe ratio, excluding an 11×11 box round the peak
  let sum = 0, sq = 0, cnt = 0;
  for (let y = 0; y < PH; y++) {
    const dy = Math.min(Math.abs(y - py), PH - Math.abs(y - py));
    for (let x = 0; x < PW; x++) {
      const dx = Math.min(Math.abs(x - px), PW - Math.abs(x - px));
      if (dy <= 5 && dx <= 5) continue;
      const v = re[y * PW + x];
      sum += v; sq += v * v; cnt++;
    }
  }
  const mean = sum / cnt;
  const std = Math.sqrt(Math.max(1e-18, sq / cnt - mean * mean));
  // Measured on this canvas, verified in a simulation: the camera turning to
  // its own right gives +x; tilting up gives -y.
  const shiftX = (px > PW / 2 ? px - PW : px) + subX;
  const shiftY = (py > PH / 2 ? py - PH : py) + subY;
  return { shiftX, shiftY, psr: (c - mean) / std };
}

export class RotationTracker {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private prev: Spectrum | null = null;
  private start: Spectrum | null = null;
  private frame = 0;
  readonly hfovDeg: number;
  readonly vfovDeg: number;

  constructor(video: HTMLVideoElement) {
    const aspect = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
    // Webcams cover roughly 65° across a 16:9 frame; a 4:3 stream is usually a
    // crop of the same sensor, so it sees less.
    this.hfovDeg = aspect > 1.5 ? 65 : 52;
    const rad = Math.PI / 180;
    this.vfovDeg = (2 * Math.atan(Math.tan((this.hfovDeg / 2) * rad) / aspect)) / rad;
    this.canvas = document.createElement("canvas");
    this.canvas.width = PW;
    this.canvas.height = PH;
    this.ctx = this.canvas.getContext("2d", { willReadFrequently: true })!;
  }

  /** Forget the history — call at the start of each attempt. */
  reset() {
    this.prev = null;
    this.start = null;
    this.frame = 0;
  }

  private spectrum(video: HTMLVideoElement): { spec: Spectrum; brightness: number; texture: number } {
    this.ctx.drawImage(video, 0, 0, PW, PH);
    const { data } = this.ctx.getImageData(0, 0, PW, PH);
    const n = PW * PH;
    const g = new Float64Array(n);
    let sum = 0;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      g[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      sum += g[i];
    }
    const mean = sum / n;
    let v = 0;
    for (let i = 0; i < n; i++) v += (g[i] - mean) ** 2;
    const std = Math.sqrt(v / n);
    // zero-mean / unit-variance: auto-exposure changes don't look like motion
    const re = new Float64Array(n), im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = std > 1e-6 ? ((g[i] - mean) / std) * WINDOW[i] : 0;
    fft2(re, im, false);
    return { spec: { re, im }, brightness: mean, texture: std };
  }

  sample(video: HTMLVideoElement): ScanSample | null {
    if (video.readyState < 2 || !video.videoWidth) return null;
    const { spec, brightness, texture } = this.spectrum(video);
    const prev = this.prev;
    this.prev = spec;
    this.frame += 1;
    if (!this.start) this.start = spec;
    if (!prev) return { rightDeg: 0, upDeg: 0, measurable: true, brightness, startMatch: null };

    const { shiftX, shiftY, psr } = phaseCorrelate(prev, spec);
    const measurable = texture > 4 && psr >= PSR_MIN;
    const ok = (v: number) => measurable && Math.abs(v) >= MIN_SHIFT;
    // Candidate's right = the camera's own left = -x.
    const rightDeg = ok(shiftX) ? (-shiftX / PW) * this.hfovDeg : 0;
    const upDeg = ok(shiftY) ? (-shiftY / PH) * this.vfovDeg : 0;
    const startMatch = this.frame % START_EVERY === 0 ? phaseCorrelate(this.start, spec).psr : null;
    return { rightDeg, upDeg, measurable, brightness, startMatch };
  }
}

/** Run `fn` for every new camera frame (falls back to ~30 Hz). Returns a stop(). */
export function onEveryFrame(video: HTMLVideoElement, fn: () => void): () => void {
  let stopped = false;
  const v = video as HTMLVideoElement & {
    requestVideoFrameCallback?: (cb: () => void) => number;
    cancelVideoFrameCallback?: (id: number) => void;
  };
  if (typeof v.requestVideoFrameCallback === "function") {
    let id = 0;
    const loop = () => {
      if (stopped) return;
      fn();
      id = v.requestVideoFrameCallback!(loop);
    };
    id = v.requestVideoFrameCallback(loop);
    return () => { stopped = true; v.cancelVideoFrameCallback?.(id); };
  }
  const t = window.setInterval(() => !stopped && fn(), 33);
  return () => { stopped = true; window.clearInterval(t); };
}

/** A short confirmation tone — the candidate can't see the screen at 180°. */
export function chime() {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(880, ctx.currentTime);
    o.frequency.setValueAtTime(1320, ctx.currentTime + 0.12);
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.4);
    o.onended = () => ctx.close();
  } catch { /* no audio — the on-screen tick still shows */ }
}

/** Grab the current camera frame as a JPEG. */
export function snapshot(video: HTMLVideoElement, maxWidth = 1280): Promise<Blob | null> {
  const scale = Math.min(1, maxWidth / (video.videoWidth || maxWidth));
  const c = document.createElement("canvas");
  c.width = Math.round((video.videoWidth || 640) * scale);
  c.height = Math.round((video.videoHeight || 360) * scale);
  c.getContext("2d")!.drawImage(video, 0, 0, c.width, c.height);
  return new Promise((resolve) => c.toBlob((b) => resolve(b), "image/jpeg", 0.82));
}
