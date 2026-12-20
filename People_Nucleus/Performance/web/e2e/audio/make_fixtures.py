"""Audio for the listening browser tests (e2e/listening.spec.ts; A-92).

    python make_fixtures.py <openWakeWord negative_reference.wav>

Writes 16 kHz mono 16-bit WAV files next to this script. Noise is made from
a fixed seed, so the files are the same every time.

- silence.wav: 6 s of silence.
- noise.wav: 10 s of no speech: fan-like noise, mains hum and keyboard clicks.
- speech.wav: 8.7 s of speech, openWakeWord's notebooks/training_tutorial_data/
  negative/negative_reference.wav (github.com/dscripka/openWakeWord, Apache 2.0).
- speech_pause.wav: 1.5 s of that speech, then 2.5 s of silence (played in a
  loop by the fake microphone: pauses that never reach 4 s).
"""

import math
import random
import struct
import sys
import wave
from pathlib import Path

RATE = 16_000
HERE = Path(__file__).parent


def write(name: str, samples: list[int]) -> None:
    with wave.open(str(HERE / name), "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(RATE)
        out.writeframes(struct.pack(f"<{len(samples)}h", *samples))


def clip(value: float) -> int:
    return max(-32768, min(32767, int(value)))


def noise(seconds: float, seed: int = 7) -> list[int]:
    rng = random.Random(seed)
    out, low = [], 0.0
    for i in range(int(RATE * seconds)):
        low = 0.97 * low + 0.03 * rng.uniform(-1, 1)  # fan: low-passed noise
        hum = math.sin(2 * math.pi * 100 * i / RATE)  # mains hum
        out.append(low * 9000 + hum * 1500 + rng.uniform(-1, 1) * 600)
    for _ in range(int(seconds * 4)):  # keyboard clicks, four a second
        at = rng.randrange(0, len(out) - 400)
        for k in range(400):
            out[at + k] += math.exp(-k / 40) * rng.uniform(-1, 1) * 9000
    return [clip(v) for v in out]


def speech(path: str) -> list[int]:
    with wave.open(path) as src:
        assert src.getframerate() == RATE and src.getnchannels() == 1
        frames = src.readframes(src.getnframes())
    return list(struct.unpack(f"<{len(frames) // 2}h", frames))


def main() -> None:
    said = speech(sys.argv[1])
    write("silence.wav", [0] * (RATE * 6))
    write("noise.wav", noise(10))
    write("speech.wav", said)
    write("speech_pause.wav", said[: int(RATE * 1.5)] + [0] * int(RATE * 2.5))


if __name__ == "__main__":
    main()
