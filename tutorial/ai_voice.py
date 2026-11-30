"""
Narrates the tutorial script (NARRATION.md) with an AI voice, for the second version of the video.

The voice is Kokoro (free and open source, Apache 2.0: fine for commercial use), run offline with
kokoro-onnx. The model and voice are downloaded once from Hugging Face into tutorial/models/.
Each chapter becomes tutorial/voice-ai/raw/NN.wav; then line it up and film it like the narrator's own:

    pip install kokoro-onnx soundfile pocketsphinx
    python tutorial/ai_voice.py
    TUT_VOICE_DIR=voice-ai python tutorial/align_voice.py
    TUT_VOICE_DIR=voice-ai TUT_OUT=tutorial/out-ai node tutorial/record.mjs
    TUT_VOICE=tutorial/voice-ai TUT_OUT=tutorial/out-ai TUT_VOICE_CLEAN=studio node tutorial/assemble.mjs

Other voices: TUT_AI_VOICE=af_bella (female), am_michael (male), bm_george (British male), bf_emma …
"""
import os
import subprocess
import sys

import numpy as np
import soundfile as sf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from align_voice import script  # noqa: E402  (the same chapter texts the narrator read)

HERE = os.path.dirname(os.path.abspath(__file__))
MODELS = os.path.join(HERE, 'models', 'kokoro')
OUT = os.path.join(HERE, 'voice-ai', 'raw')
VOICE = os.environ.get('TUT_AI_VOICE', 'af_heart')
# Kokoro speaks briskly; a little slower, with real pauses between sentences, suits a tutorial.
SPEED = float(os.environ.get('TUT_AI_SPEED', '0.82'))
# The "timestamped" export takes a fractional speed (the plain one rounds it to a whole number).
HUB = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX-timestamped/resolve/main'

# How a few words should sound (the script's spelling is kept everywhere else).
SAY = {'Tunde': 'Toon-day', "Tunde's": "Toon-day's", 'standup': 'stand-up'}


def fetch(url, dest):
    if not os.path.exists(dest):
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        subprocess.run(['curl', '-sfL', '-o', dest, url], check=True)
    return dest


ENGINE = os.environ.get('TUT_AI_ENGINE', 'kokoro')
# Chatterbox: how expressive (0.5 is neutral) and how closely it follows its own pace (lower = slower, more deliberate).
EXAGGERATION = float(os.environ.get('TUT_AI_EXAGGERATION', '0.6'))
PACE = float(os.environ.get('TUT_AI_CFG', '0.35'))
PAUSE = 0.42  # seconds between sentences
# Chatterbox talks briskly (about 200 words a minute): ease it to about 175, keeping its pitch.
TEMPO = float(os.environ.get('TUT_AI_TEMPO', '0.88'))


def stretch(path, tempo):
    """Slower without sounding lower (Rubber Band time-stretch, as used in music production)."""
    if abs(tempo - 1) < 0.01:
        return
    tmp = path + '.tmp.wav'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', path, '-af', f'rubberband=tempo={tempo}:pitch=1:transients=smooth:formant=preserved', tmp], check=True)
    os.replace(tmp, path)


def sentences(text):
    import re
    return [s.strip() for s in re.split(r'(?<=[.!?])\s+(?=[A-Z"“])', text) if s.strip()]


def chatterbox(texts):
    """Chatterbox (Resemble AI, MIT licence): expressive narration, one sentence at a time."""
    import torch
    from chatterbox.tts import ChatterboxTTS

    torch.set_num_threads(os.cpu_count() or 4)
    os.environ.setdefault('HF_HUB_DISABLE_XET', '1')
    tts = ChatterboxTTS.from_pretrained(device='cpu')
    for chapter, text in texts.items():
        torch.manual_seed(7)
        spoken = ' '.join(SAY.get(w, w) for w in text.split(' '))
        parts = []
        for line in sentences(spoken):
            wav = tts.generate(line, exaggeration=EXAGGERATION, cfg_weight=PACE).squeeze(0).numpy().astype(np.float32)
            parts += [wav, np.zeros(int(tts.sr * PAUSE), dtype=np.float32)]
        pad = np.zeros(int(tts.sr * 0.3), dtype=np.float32)
        audio = np.concatenate([pad, *parts[:-1], pad])
        dest = os.path.join(OUT, f'{chapter}.wav')
        sf.write(dest, audio, tts.sr)
        stretch(dest, TEMPO)
        print(f'{chapter}: {sf.info(dest).duration:.1f}s', flush=True)


def main():
    os.makedirs(OUT, exist_ok=True)
    texts = script()
    if 'm1' in texts:
        texts.pop('05', None)  # the team-member chapters (m1, m2) replace it
    only = os.environ.get('TUT_ONLY')
    if only:
        texts = {k: v for k, v in texts.items() if k in only.split(',')}
    if ENGINE == 'chatterbox':
        return chatterbox(texts)
    from kokoro_onnx import Kokoro

    model = fetch(f'{HUB}/onnx/model.onnx', os.path.join(MODELS, 'model.onnx'))
    voice_bin = fetch(f'{HUB}/voices/{VOICE}.bin', os.path.join(MODELS, f'{VOICE}.bin'))
    voices = os.path.join(MODELS, f'{VOICE}.npz')
    np.savez(voices, **{VOICE: np.fromfile(voice_bin, dtype=np.float32).reshape(-1, 1, 256)})
    tts = Kokoro(model, voices)
    for chapter, text in texts.items():
        spoken = ' '.join(SAY.get(w, w) for w in text.split(' '))
        samples, rate = tts.create(spoken, voice=VOICE, speed=SPEED, lang='en-us', sentence_pause=0.6, clause_pause=0.2)
        pad = np.zeros(int(rate * 0.3), dtype=np.float32)
        sf.write(os.path.join(OUT, f'{chapter}.wav'), np.concatenate([pad, samples, pad]), rate)
        print(f'{chapter}: {len(samples) / rate:.1f}s')


if __name__ == '__main__':
    main()
