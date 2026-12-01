"""
Studio-cleans the narrator's recordings, so a phone recording made in an ordinary room sounds like
a voice-over booth: no wind, hiss, room noise, breaths or mouth noises between words, and the same
voice.

1. Speech enhancement with MossFormer2_SE_48K (ClearerVoice-Studio, Apache 2.0: free for
   commercial use), a neural model that keeps the voice and drops everything else. It runs offline;
   the model downloads once from Hugging Face.
2. A steep low cut at 80 Hz (below the voice): the model leaves the deep thump of wind on the
   microphone, and this takes it out.
3. Between sentences and phrases (found from the word timings in alignment.json), whatever is left,
   such as a breath, a lip smack or a puff of wind, is faded right down. Words are never touched:
   each keeps a little room before and after it.

Reads tutorial/voice/NN.wav (the trimmed clips align_voice.py writes) and writes
tutorial/voice/clean/NN.wav, with the same length and timing, so the filming needs no change:

    pip install clearvoice
    python tutorial/enhance_voice.py
    TUT_VOICE=tutorial/voice/clean TUT_VOICE_CLEAN=polish node tutorial/assemble.mjs

The model's raw output is kept in tutorial/voice/enhanced/ so the second step can be re-tuned
quickly (TUT_ONLY=00,07 to redo some clips).
"""
import json
import os
import re
import subprocess
import sys

import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfiltfilt

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, os.environ.get('TUT_VOICE_DIR', 'voice'))
MODEL_OUT = os.path.join(SRC, 'enhanced')
OUT = os.path.join(SRC, 'clean')
MODELS = os.path.join(HERE, 'models')
SR = 48000
BEFORE, AFTER = 0.09, 0.17  # seconds kept around every word
FADE = 0.04  # seconds
FLOOR = 10 ** (-42 / 20)  # what's left between phrases: -42 dB, effectively silent
MIN_GAP = 0.22  # shorter pauses are left as they are (they sound natural)


def load(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def enhance(names):
    """The neural pass, for the clips that don't have one yet (or whose recording changed)."""
    todo = [n for n in names if not os.path.exists(os.path.join(MODEL_OUT, f'{n}.wav')) or os.path.getmtime(os.path.join(MODEL_OUT, f'{n}.wav')) < os.path.getmtime(os.path.join(SRC, f'{n}.wav'))]
    if not todo:
        return
    os.environ.setdefault('HF_HUB_DISABLE_XET', '1')
    from clearvoice import ClearVoice

    # ClearVoice keeps its model in ./checkpoints: put that in tutorial/models (not saved in git).
    os.makedirs(MODELS, exist_ok=True)
    os.chdir(MODELS)
    cv = ClearVoice(task='speech_enhancement', model_names=['MossFormer2_SE_48K'])
    tmp = os.path.join(MODEL_OUT, '_in.wav')
    for n in todo:
        sf.write(tmp, load(os.path.join(SRC, f'{n}.wav')), SR)
        out = np.asarray(cv(input_path=tmp, online_write=False), dtype=np.float32).squeeze()
        sf.write(os.path.join(MODEL_OUT, f'{n}.wav'), out, SR, subtype='FLOAT')
        print(f'{n}: enhanced', flush=True)
    os.remove(tmp)


def low_cut(x, hz=80):
    """48 dB per octave below `hz`, with no phase smear (filtered forwards and backwards)."""
    return sosfiltfilt(butter(4, hz, 'highpass', fs=SR, output='sos'), x).astype(np.float32)


def voiced(x):
    """How strongly a short frame repeats at a speaking pitch (75-400 Hz): ~0.8 for a vowel,
    ~0.2 for a breath, a click or wind."""
    x = x - x.mean()
    ac = np.correlate(x, x, 'full')[len(x) - 1:]
    return float(ac[SR // 400: SR // 75].max() / (ac[0] + 1e-12))


def level(x):
    return 20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-9)


def word_mask(x, words, name):
    """Where the words are (plus a little room around each), and pauses too short to matter."""
    keep = np.zeros(len(x), dtype=bool)
    for _, start, end in words:
        keep[max(0, int((start - BEFORE) * SR)): int((end + AFTER) * SR)] = True
    # A voice in a pause is a word the timings missed: that part is kept too. (Breaths, lip smacks
    # and wind are unvoiced, or quiet.)
    speech, frame = level(x[keep]), int(0.05 * SR)
    for i in range(0, len(x) - frame, frame):
        f = x[i: i + frame]
        if not keep[i: i + frame].any() and (level(f) > speech - 10 or (level(f) > speech - 30 and voiced(f) > 0.55)):
            print(f'   {name}: something loud at {i / SR:.2f}s between words; left as it is')
            keep[max(0, i - frame): i + 2 * frame] = True
    edges = np.flatnonzero(np.diff(np.concatenate([[1], keep.astype(np.int8), [1]])))
    for a, b in zip(edges[::2], edges[1::2]):
        if (b - a) / SR < MIN_GAP:
            keep[a:b] = True
    return keep


def gain_curve(keep):
    """1 over the words, FLOOR in the pauses, with smooth fades that sit wholly inside the pauses."""
    n = int(FADE * SR)
    grown = np.convolve(keep.astype(np.float32), np.ones(2 * n + 1, dtype=np.float32), mode='same') > 0
    gain = np.where(grown, 1.0, FLOOR).astype(np.float32)
    win = np.hanning(2 * n + 1).astype(np.float32)
    gain = np.convolve(np.pad(gain, n, mode='edge'), win / win.sum(), mode='valid')
    gain[keep] = 1.0
    return gain


def main():
    alignment = json.load(open(os.path.join(SRC, 'alignment.json')))
    names = sorted(f[:-4] for f in os.listdir(SRC) if re.match(r'^(\d\db?|m\d)\.wav$', f))
    only = os.environ.get('TUT_ONLY')
    if only:
        names = [n for n in names if n in only.split(',')]
    if not names:
        sys.exit(f'No clips in {SRC} (run align_voice.py first)')
    os.makedirs(MODEL_OUT, exist_ok=True)
    os.makedirs(OUT, exist_ok=True)
    enhance(names)
    for n in names:
        x = low_cut(load(os.path.join(MODEL_OUT, f'{n}.wav')))
        words = alignment.get(n, {}).get('words', [])
        if words:
            x = x * gain_curve(word_mask(x, words, n))
        sf.write(os.path.join(OUT, f'{n}.wav'), np.stack([x, x], 1), SR, subtype='PCM_24')
        print(f'{n}: clean ({len(x) / SR:.1f}s)', flush=True)


if __name__ == '__main__':
    main()
