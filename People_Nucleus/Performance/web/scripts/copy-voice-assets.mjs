// The files Alex's microphone needs in the browser (A-92, A-93), copied
// from the installed packages so their versions always match package.json:
// the speech detector (Silero VAD through @ricky0123/vad-web) and ONNX
// Runtime's WebAssembly. Served from /voice/runtime/; not committed.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(web, "public", "voice", "runtime");
const files = [
  ["@ricky0123/vad-web/dist/silero_vad_v5.onnx", "silero_vad_v5.onnx"],
  [
    "@ricky0123/vad-web/dist/vad.worklet.bundle.min.js",
    "vad.worklet.bundle.min.js",
  ],
  [
    "onnxruntime-web/dist/ort-wasm-simd-threaded.wasm",
    "ort-wasm-simd-threaded.wasm",
  ],
  [
    "onnxruntime-web/dist/ort-wasm-simd-threaded.mjs",
    "ort-wasm-simd-threaded.mjs",
  ],
];
mkdirSync(out, { recursive: true });
for (const [from, to] of files) {
  copyFileSync(join(web, "node_modules", from), join(out, to));
}
console.log(`voice assets: ${files.length} files in public/voice/runtime`);
