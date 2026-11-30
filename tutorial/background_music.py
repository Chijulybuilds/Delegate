"""
Composes the tutorial's background music: an original, calm, modern bed (nothing licensed).

Warm extended chords (D major 9, B minor 11, G major 9, A sus) that change every four bars at
96 BPM, a soft plucked arpeggio for forward motion, a gentle low pulse, a touch of echo and a
room reverb. It is meant to sit very low under the narration (assemble.mjs levels and ducks it).

    python tutorial/background_music.py            # writes tutorial/music/bed.wav (7 minutes)
    TUT_MUSIC_SECONDS=480 python tutorial/background_music.py
"""
import os

import numpy as np
import soundfile as sf
from scipy.signal import fftconvolve

SR = 48000
BPM = 96
BEAT = 60 / BPM
BAR = 4 * BEAT
CHORD = 4 * BAR  # 10 s
SECONDS = float(os.environ.get('TUT_MUSIC_SECONDS', '420'))
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'music', 'bed.wav')
rng = np.random.default_rng(11)

# Voicings (MIDI): spread wide, no thirds crowded at the bottom.
CHORDS = [
    [50, 57, 61, 64, 66],  # D maj9
    [47, 54, 57, 62, 64],  # B m11
    [43, 50, 54, 57, 59],  # G maj9
    [45, 52, 59, 61, 64],  # A sus2 / A6
]
ARP = [  # upper-octave chord tones for the pluck pattern
    [74, 78, 81, 76, 73, 78, 81, 85],
    [71, 74, 78, 76, 74, 78, 81, 78],
    [67, 71, 74, 78, 74, 71, 74, 79],
    [69, 73, 76, 71, 73, 76, 81, 76],
]
hz = lambda m: 440.0 * 2 ** ((m - 69) / 12)


def pad_note(freq, length):
    """A soft, slightly chorused pad note: three detuned voices, rolled-off harmonics, stereo."""
    t = np.arange(int(length * SR)) / SR
    out = np.zeros((len(t), 2))
    for cents, pan in ((-7, 0.25), (0, 0.5), (7, 0.75)):
        f = freq * 2 ** (cents / 1200)
        voice = np.zeros(len(t))
        for k in range(1, 13):
            if k * f > 3200:
                break
            voice += np.sin(2 * np.pi * k * f * t + rng.uniform(0, 2 * np.pi)) / k ** 1.8
        out[:, 0] += voice * np.cos(pan * np.pi / 2)
        out[:, 1] += voice * np.sin(pan * np.pi / 2)
    wobble = 1 + 0.06 * np.sin(2 * np.pi * 0.11 * t + rng.uniform(0, 6))  # slow breathing
    return out * wobble[:, None]


def envelope(n, attack, release):
    env = np.ones(n)
    a, r = int(attack * SR), int(release * SR)
    env[:a] = np.sin(np.linspace(0, np.pi / 2, a)) ** 2
    env[-r:] *= np.cos(np.linspace(0, np.pi / 2, r)) ** 2
    return env


def pluck(freq, length=1.1):
    t = np.arange(int(length * SR)) / SR
    tone = np.sin(2 * np.pi * freq * t) + 0.35 * np.sin(4 * np.pi * freq * t) + 0.12 * np.sin(6 * np.pi * freq * t)
    env = np.exp(-t / 0.32) * np.minimum(1, t / 0.004)
    return tone * env


def kick(length=0.45):
    t = np.arange(int(length * SR)) / SR
    f = 46 + 40 * np.exp(-t / 0.05)
    phase = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(phase) * np.exp(-t / 0.16)


def reverb(x, seconds=2.6, decay=0.85, wet=0.3):
    n = int(seconds * SR)
    t = np.arange(n) / SR
    ir = np.stack([rng.standard_normal(n), rng.standard_normal(n)], 1) * np.exp(-t / decay)[:, None]
    ir = fftconvolve(ir, np.ones((48, 1)) / 48, mode='same', axes=0)  # darker tail
    ir /= np.sqrt((ir ** 2).sum(0))
    tail = np.stack([fftconvolve(x[:, c], ir[:, c])[: len(x)] for c in range(2)], 1)
    return x * (1 - wet) + tail * wet


def place(buf, sound, at):
    i = int(at * SR)
    j = min(len(buf), i + len(sound))
    if j > i:
        buf[i:j] += sound[: j - i]


def cycle(with_pulse):
    """One 40-second pass through the four chords."""
    n = int(4 * CHORD * SR) + int(4 * SR)
    pad, plk, low = np.zeros((n, 2)), np.zeros((n, 2)), np.zeros((n, 2))
    for c, chord in enumerate(CHORDS):
        start = c * CHORD
        length = CHORD + 3.0
        for m in chord:
            note = pad_note(hz(m), length) * envelope(int(length * SR), 2.2, 3.0)[:, None]
            place(pad, note, start)
        root = hz(chord[0] - 12)
        t = np.arange(int(length * SR)) / SR
        sub = np.sin(2 * np.pi * root * t) * envelope(len(t), 1.5, 3.0) * 0.5
        place(low, np.stack([sub, sub], 1), start)
        if with_pulse:
            for b in range(16 * 2):  # eighth notes over four bars
                p = pluck(hz(ARP[c][b % 8])) * (0.75 + 0.25 * rng.random()) * (1.0 if b % 2 == 0 else 0.7)
                pan = 0.35 + 0.3 * ((b * 3) % 5) / 4
                place(plk, np.stack([p * np.cos(pan * np.pi / 2), p * np.sin(pan * np.pi / 2)], 1), start + b * BEAT / 2)
            for beat in range(16):
                if beat % 2 == 0:
                    k = kick() * (0.9 if beat % 4 == 0 else 0.55)
                    place(low, np.stack([k, k], 1), start + beat * BEAT)
    # A dotted-eighth echo on the plucks.
    d = int(0.75 * BEAT * SR)
    echo = np.zeros_like(plk)
    echo[d:] += plk[:-d] * 0.32
    echo[2 * d:] += plk[:-2 * d] * 0.12
    plk = plk + echo
    return pad * 0.16 + plk * 0.12 + low * 0.2


def main():
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    intro, main_ = cycle(False), cycle(True)
    span = int(4 * CHORD * SR)
    total = int(SECONDS * SR) + int(4 * SR)
    mix = np.zeros((total, 2))
    at, k = 0, 0
    while at < total:
        part = intro if k == 0 else main_
        end = min(total, at + len(part))
        mix[at:end] += part[: end - at]
        at += span
        k += 1
    mix = reverb(mix)
    mix = mix[: int(SECONDS * SR)]
    mix *= envelope(len(mix), 3.0, 5.0)[:, None]
    mix /= np.abs(mix).max() / 0.7
    sf.write(OUT, mix.astype(np.float32), SR, subtype='PCM_24')
    print(f'wrote {OUT}: {len(mix) / SR:.0f}s')


if __name__ == '__main__':
    main()
