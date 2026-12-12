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

Chatterbox (TUT_AI_ENGINE=chatterbox) can also speak in a copy of a real voice, from a clean
10-20 second sample of it (TUT_AI_REF=path/to/sample.wav). That is how the team-member chapters
(m1, m2) of the narrator's own version are voiced when they haven't been recorded:

    TUT_AI_ENGINE=chatterbox TUT_AI_REF=tutorial/voice/clean/sample.wav TUT_AI_OUT=tutorial/voice/raw \
      TUT_ONLY=m1,m2 python tutorial/ai_voice.py
"""
import difflib
import os
import re
import subprocess
import sys

import numpy as np
import soundfile as sf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from align_voice import script  # noqa: E402  (the same chapter texts the narrator read)

HERE = os.path.dirname(os.path.abspath(__file__))
MODELS = os.path.join(HERE, 'models', 'kokoro')
OUT = os.environ.get('TUT_AI_OUT') or os.path.join(HERE, 'voice-ai', 'raw')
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
# A sample of the voice to speak in (Chatterbox only); without one it uses its own voice.
REF = os.environ.get('TUT_AI_REF') or None
# Say each sentence up to this many times and keep the clearest (needs faster-whisper).
TAKES = int(os.environ.get('TUT_AI_TAKES', '1'))


def stretch(path, tempo):
    """Slower without sounding lower (Rubber Band time-stretch, as used in music production)."""
    if abs(tempo - 1) < 0.01:
        return
    tmp = path + '.tmp.wav'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', path, '-af', f'rubberband=tempo={tempo}:pitch=1:transients=smooth:formant=preserved', tmp], check=True)
    os.replace(tmp, path)


def sentences(text):
    return [s.strip() for s in re.split(r'(?<=[.!?])\s+(?=[A-Z"“])', text) if s.strip()]


def load_chatterbox():
    import torch
    from chatterbox.tts import ChatterboxTTS

    torch.set_num_threads(os.cpu_count() or 4)
    os.environ.setdefault('HF_HUB_DISABLE_XET', '1')
    return ChatterboxTTS.from_pretrained(device='cpu')


# Names a speech recogniser spells its own way: they count as heard.
NAMES = {'tunde', "tunde's", 'tundes', 'bakare', 'ada', 'sara', "sara's", 'saras', 'lumi', 'brightpath'}
_whisper = None


def words(text):
    text = text.lower().replace('’', "'").replace('p.m.', 'pm').replace('6 pm', 'six pm').replace('6pm', 'six pm')
    return re.findall(r"[a-z']+", text)


def hear(wav, rate, text):
    """How much of `text` a speech recogniser (faster-whisper, offline) understands in `wav` (0-1),
    how fast it's said (words a minute) and what it heard."""
    global _whisper
    if _whisper is None:
        from faster_whisper import WhisperModel

        _whisper = WhisperModel('small.en', device='cpu', compute_type='int8')
    if rate != 16000:
        wav = np.interp(np.arange(0, len(wav), rate / 16000), np.arange(len(wav)), wav).astype(np.float32)
    segments, _ = _whisper.transcribe(wav, word_timestamps=True, beam_size=5, language='en')
    heard = [w for seg in segments for w in seg.words]
    want = [w for w in words(text) if w not in NAMES]
    got = [w for w in words(''.join(h.word for h in heard)) if w in set(want)]
    understood = difflib.SequenceMatcher(a=want, b=got, autojunk=False).ratio() if want else 1.0
    span = heard[-1].end - heard[0].start if len(heard) > 1 else 0
    return understood, (len(heard) / span * 60 if span else 0), ''.join(h.word for h in heard).strip()


def speak(tts, text, dest, *, ref=None, exaggeration=EXAGGERATION, pace=PACE, tempo=TEMPO, pause=PAUSE, pad=0.3, seed=7, split=True, takes=1):
    """One passage, a sentence at a time (steadier for long passages; `split=False` for a short line,
    which sounds more natural said in one go), with a pause between sentences. With `takes` > 1,
    each sentence is said up to that many times and the take a speech recogniser understands best
    is kept (an AI voice now and then slurs or drops a word)."""
    import torch

    torch.manual_seed(seed)
    parts = []
    spoken = ' '.join(SAY.get(w, w) for w in text.split(' '))
    pairs = list(zip(sentences(text), sentences(spoken))) if split else [(text, spoken)]
    for n, (written, said) in enumerate(pairs):
        best = None
        for take in range(takes):
            if take:
                torch.manual_seed(seed + 1000 * take + n)
            wav = tts.generate(said, audio_prompt_path=ref, exaggeration=exaggeration, cfg_weight=pace).squeeze(0).numpy().astype(np.float32)
            if takes == 1:
                best = (1, wav)
                break
            understood, _, heard = hear(wav, tts.sr, written)
            if take or understood < 1:
                print(f'   take {take + 1}: {understood:.0%} understood: {heard}', flush=True)
            if best is None or understood > best[0]:
                best = (understood, wav)
            if understood >= 0.999:
                break
        parts += [best[1], np.zeros(int(tts.sr * pause), dtype=np.float32)]
    room = np.zeros(int(tts.sr * pad), dtype=np.float32)
    sf.write(dest, np.concatenate([room, *parts[:-1], room]), tts.sr)
    stretch(dest, tempo)
    return sf.info(dest).duration


def chatterbox(texts):
    """Chatterbox (Resemble AI, MIT licence): expressive narration, in its own voice or a copy of REF."""
    tts = load_chatterbox()
    for chapter, text in texts.items():
        seconds = speak(tts, text, os.path.join(OUT, f'{chapter}.wav'), ref=REF, takes=TAKES)
        print(f'{chapter}: {seconds:.1f}s', flush=True)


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
