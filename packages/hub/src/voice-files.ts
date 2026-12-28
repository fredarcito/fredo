// What Fredo speaks with: ZONOS3-Mini (Zyphra, Apache-2.0), converted for Apple's processors by
// mlx-community. Only the files we know, and without the part that copies someone's voice.
import { REQUIREMENTS } from './scribe-files.ts';

export const VOICE_URL = 'https://huggingface.co/mlx-community/ZONOS3-Mini/resolve/c3b1320037be83fdbe57586bd6678573de1789f4/';
/** The ones that were made for Spanish. */
export const VOICES = ['rodrigo', 'ximena'] as const;
/** The room his voice is in (`TONES` in the program below). `today`: none. */
export const VOICE_TONES = ['today', 'light', 'echo'] as const;
/** Path, bytes, SHA-256. */
export const VOICE_MODEL: readonly (readonly [string, number, string])[] = [
  ['config.json', 30333, 'd8df208560722933c0cabf0c41ef6a9dd8e230217d7fc65498a51ecf92a1632f'],
  ['tokenizer.json', 559287, '90322f910600027dee7fe63d400d1d9dc1035c167d560aadf0871e3661d08bf3'],
  ['voices.json', 1290, 'ae62e3034f50e45f7e28cd74c485bf16bc4fcb87aff7d2ce219b36fecdee50f4'],
  ['codec/config.json', 33751, 'db61914017434dbeedd2e6d5dc7e5c7920f47de95ef545848bdbec09b7d144fa'],
  ['voices/Rodrigo_es_M_1.embedding.npz', 1040, '823fb3b619aca47104bb1dc040f40fc51b944709818390992ae5f3253b3a6408'],
  ['voices/Ximena_es_F_1.embedding.npz', 1040, '26d14dc343a682dbb1757a918c40f632128f53b1484506f16c3d45b58e8cdfa0'],
  ['codec/model.safetensors', 452335255, '1848f4160413d75f7e01bf2919bf23671f97fc0d2fb397c575a0a1ce18a2e9b6'],
  ['model.safetensors', 909979244, '43c056e279153165c91ba691f030d2034bcbb23a760039e6f121fe409245ec66'],
];
/** The same as the meetings', and what writes numbers out (Zyphra, Apache-2.0). */
export const VOICE_REQUIREMENTS = `${REQUIREMENTS}zyphra-textnorm==0.4.3 --hash=sha256:16b70dd8ece57f7ff07889b9ab7809c900b77a452ab1968749777350cdaa1b79
`;

/** Argument: the model. Each line of the input is {"text","voice","lang","tone"}; each answer is its size
 *  in four bytes (little-endian) and that sound, 16-bit mono at 44100 Hz. Size 0: it failed. */
export const SPEAKER = String.raw`"""Fredo's voice, without internet: text comes in, sound goes out."""
import functools, json, os, struct, sys
out = os.fdopen(os.dup(1), "wb")
os.dup2(2, 1)  # what a package prints is not sound
import mlx.core as mx
import numpy as np
from mlx_audio.tts.utils import load_model
from pathlib import Path
from zyphra_textnorm import Normalizer

RATE = 44100
LEVEL, CEILING = 10 ** (-12 / 20), 0.94

def louden(x):
    """As loud as his other sounds, out of a very small speaker (or a phone): without the lows it
    cannot play, the speech at one level, and the peaks held down just before they come."""
    w = 2 * np.pi * 220 / RATE
    a, c = np.sin(w) / np.sqrt(2), np.cos(w)
    n = len(x) + RATE // 4
    z = np.exp(-2j * np.pi * np.arange(n // 2 + 1) / n)
    cut = ((1 + c) / 2 * (1 - z) ** 2) / (1 + a - 2 * c * z + (1 - a) * z * z)
    x = np.fft.irfft(np.fft.rfft(x, n) * cut, n)[:len(x)]
    piece = RATE // 20
    powers = np.square(x[:len(x) // piece * piece]).reshape(-1, piece).mean(1)
    said = powers[powers > powers.max(initial=1e-9) / 100]
    return hold(x * min(20, LEVEL / np.sqrt(said.mean() if len(said) else 1)))

def hold(x):
    at = np.arange(len(x))
    # Down in a straight line before each peak, and slowly up after it.
    slope = 1 / (RATE * 0.004)
    wanted = np.minimum(1, CEILING / np.maximum(1e-9, np.abs(x)))
    wanted = np.minimum.accumulate((wanted + at * slope)[::-1])[::-1] - at * slope
    held = np.maximum.accumulate(np.log(np.maximum(1e-9, 1 - wanted)) + at / (RATE * 0.06)) - at / (RATE * 0.06)
    return x * (1 - np.exp(held))

HOP = RATE // 100
db = lambda d: 10 ** (d / 20)
high = lambda f, at, order: 1 / np.sqrt(1 + (at / f) ** (2 * order))
low = lambda f, at, order: 1 / np.sqrt(1 + (f / at) ** (2 * order))

def curve(x, gain):
    n = len(x) + RATE // 4
    return np.fft.irfft(np.fft.rfft(x, n) * gain(np.maximum(np.fft.rfftfreq(n, 1 / RATE), 1)), n)[:len(x)]

def powers(x):
    p = np.square(x[:len(x) // HOP * HOP]).reshape(-1, HOP).mean(1)
    k = np.exp(-0.5 * (np.arange(-6, 7) / 2) ** 2)
    return np.convolve(np.pad(p, 6, "edge"), k / k.sum(), "valid")

# A voice with nothing around it sounds like the box it comes from: his other sounds are in a room.
# The voice stays as it is; tail, the seconds until the room is gone, and wet, how loud it is next
# to the voice (dB).
TONES = {"light": dict(tail=0.6, wet=-12), "echo": dict(tail=0.9, wet=-8)}

@functools.lru_cache(4)
def walls(tail):
    """What a small room gives back of one clap: a few walls, then a haze that loses its highs first."""
    at = np.arange(int(RATE * tail)) / RATE
    haze = np.random.default_rng(7).standard_normal((2, len(at)))
    late = np.clip((at - 0.012) / 0.03, 0, 1)
    room = late * (curve(haze[0], lambda f: low(f, 1800, 1)) * np.exp(-6.9 * at / tail) * 1.6 + curve(haze[1], lambda f: high(f, 1800, 1) * low(f, 6500, 1)) * np.exp(-6.9 * at / tail / 0.55))
    room /= np.sqrt(np.square(room).sum())
    for ms, gain in ((11, 0.32), (17, -0.26), (23, 0.22), (31, -0.17), (41, 0.13)):
        room[int(RATE * ms / 1000)] += gain
    return room * np.clip((tail - at) / 0.05, 0, 1) / np.sqrt(np.square(room).sum())

def around(x, tail, wet):
    room, n = walls(tail), len(x) + int(RATE * tail)
    back = np.fft.irfft(np.fft.rfft(curve(x, lambda f: high(f, 380, 2)), n) * np.fft.rfft(room, n), n)
    p = powers(x)
    return np.pad(x, (0, n - len(x))) + back * db(wet) * np.sqrt(p.mean() / max(1e-9, np.square(back[:len(x)]).mean()))

mx.set_cache_limit(256 * 1024**2)
model = load_model(Path(sys.argv[1]))
mx.eval(model.parameters())
normal = Normalizer()

# The same words again, to compare how they sound, are the same take.
@functools.lru_cache(4)
def take(text, voice, lang):
    text = normal.normalize(text, lang)
    sound = [np.array(r.audio, np.float64).reshape(-1) for r in model.generate(text=text, voice=voice, lang_code=lang)]
    return np.concatenate(sound)

def speak(text, voice, lang, tone="today"):
    x = take(text, voice, lang)
    x = louden(x)
    if tone in TONES:
        x = hold(around(x, **TONES[tone]))
    return (np.clip(x, -1, 1) * 32767).astype("<i2").tobytes()

for line in sys.stdin:
    try:
        sound = speak(**json.loads(line))
    except Exception as error:
        print("voice:", repr(error)[:300], file=sys.stderr, flush=True)
        sound = b""
    out.write(struct.pack("<I", len(sound)) + sound)
    out.flush()
`;
