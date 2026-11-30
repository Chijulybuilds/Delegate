"""
Lines up the narrator's recordings with the script, word by word, so the video can follow the voice.

Put the phone recordings in tutorial/voice/raw/, named by chapter (00.aac, 01.m4a, … 08b.aac, 13.aac).
For each one this:
  - finds when every word of that chapter's script (NARRATION.md) is said (forced alignment with
    PocketSphinx, which runs offline: `pip install pocketsphinx`);
  - trims the silence before the first word and after the last;
  - writes tutorial/voice/NN.wav (the trimmed clip) and tutorial/voice/alignment.json (word times,
    in seconds from the start of the trimmed clip), which record.mjs uses to time every click.

    python tutorial/align_voice.py
"""
import json
import os
import re
import subprocess
import sys
import tempfile
import wave

import pocketsphinx
from pocketsphinx import Decoder

HERE = os.path.dirname(os.path.abspath(__file__))
# Which narration: tutorial/voice (the narrator's own) or another folder, e.g. TUT_VOICE_DIR=voice-ai.
OUT = os.path.join(HERE, os.environ.get('TUT_VOICE_DIR', 'voice'))
RAW = os.path.join(OUT, 'raw')
MODEL = os.path.join(os.path.dirname(pocketsphinx.__file__), 'model', 'en-us')
BEFORE, AFTER = 0.25, 0.45  # seconds of room kept before the first word and after the last

# Names and words the pronunciation dictionary doesn't know, spelled the way they sound.
SOUNDS_LIKE = {
    'whatsapp': 'whats app', 'brightpath': 'bright path', 'lumi': 'lou me', 'tunde': 'tune day', 'sara': 'sarah',
    "sara's": "sarah's", 'standup': 'stand up', 'colour': 'color', 'favourite': 'favorite', 'playbooks': 'play books',
    'leaderboard': 'leader board', 'unblock': 'un block', 'workspace': 'work space', 'six-digit': 'six digit',
    "something's": 'something is',
}


def script():
    """Each chapter's spoken text from NARRATION.md (the lines starting with ">")."""
    src = open(os.path.join(HERE, 'NARRATION.md'), encoding='utf-8').read()
    out = {}
    for m in re.finditer(r'^### ([0-9a-z]+) ·.*?(?=^### |\Z)', src, re.S | re.M):
        n, body = m.group(1), m.group(0)
        parts = re.split(r'\*\*Clip `08b`\*\*', body) if n == '08' else [body]
        for key, part in zip([n, n + 'b'], parts):
            out[key] = ' '.join(line[1:].strip() for line in part.splitlines() if line.startswith('>'))
    return out


def vocabulary():
    words = set()
    for line in open(os.path.join(MODEL, 'cmudict-en-us.dict'), encoding='utf-8'):
        words.add(line.split(' ', 1)[0].split('(')[0])
    return words


def tokens(text, vocab):
    out = []
    for w in re.findall(r"[a-zA-Z][a-zA-Z'\-]*", text.lower().replace('’', "'")):
        for p in SOUNDS_LIKE.get(w, w).replace('-', ' ').split():
            if p in vocab:
                out.append(p)
            elif p.replace("'", '') in vocab:
                out.append(p.replace("'", ''))
            else:
                print(f'   (not in the dictionary, skipped: {p})', file=sys.stderr)
    return out


def align(wav16, words):
    d = Decoder(hmm=os.path.join(MODEL, 'en-us'), dict=os.path.join(MODEL, 'cmudict-en-us.dict'), samprate=16000, bestpath=False, loglevel='ERROR')
    d.set_align_text(' '.join(words))
    with wave.open(wav16) as w:
        data = w.readframes(w.getnframes())
    d.start_utt()
    d.process_raw(data, full_utt=True)
    d.end_utt()
    if not d.hyp():
        return None
    return [(s.word.split('(')[0], s.start_frame / 100, s.end_frame / 100) for s in d.seg() if not s.word.startswith(('<', '['))]


def duration(path):
    return float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path]).decode().strip())


def main():
    texts = script()
    vocab = vocabulary()
    result = {}
    files = sorted(f for f in os.listdir(RAW) if re.match(r'^(\d\db?|m\d)\.', f))
    if not files:
        sys.exit(f'No recordings in {RAW}')
    for f in files:
        n = f.split('.')[0]
        src = os.path.join(RAW, f)
        words = tokens(texts[n], vocab)
        with tempfile.TemporaryDirectory() as tmp:
            wav16 = os.path.join(tmp, 'a.wav')
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', src, '-ac', '1', '-ar', '16000', '-sample_fmt', 's16', wav16], check=True)
            got = align(wav16, words)
        total = duration(src)
        if not got:
            print(f'{n}: could not line it up with the script (was something different said?); used as it is')
            start, end, got = 0.0, total, []
        else:
            start = max(0.0, got[0][1] - BEFORE)
            end = min(total, got[-1][2] + AFTER)
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', f'{start:.3f}', '-to', f'{end:.3f}', '-i', src, '-ar', '48000', '-ac', '2', os.path.join(OUT, f'{n}.wav')], check=True)
        result[n] = {
            'length': round(end - start, 3),
            'words': [[w, round(a - start, 2), round(b - start, 2)] for w, a, b in got],
        }
        print(f'{n}: {len(got)}/{len(words)} words lined up, {end - start:.1f}s after trimming {start:.1f}s of silence')
    with open(os.path.join(OUT, 'alignment.json'), 'w') as fh:
        json.dump(result, fh, indent=1)


if __name__ == '__main__':
    main()
