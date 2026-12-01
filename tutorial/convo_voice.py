"""
Voices the voice-assistant conversation of chapter 8 (convo/lines.json), so it's heard, not only
read: the assistant ("lumi" lines) in Chatterbox's own voice, and the person ("you" lines) in a copy
of the narrator's voice, made from a clean sample of it (TUT_AI_REF; see ai_voice.py). Writes
tutorial/convo/<id>.wav. mock-gemini.mjs then plays each line for exactly that long, and the
recorder notes when each was said so assemble.mjs can put the sound in the right place.

An AI voice sometimes slurs or drops a word, so each line is said a few times (TUT_TAKES, default 3)
and a speech recogniser (faster-whisper, offline) picks the take it understands best, at the most
natural pace.

    pip install chatterbox-tts faster-whisper
    TUT_AI_REF=tutorial/voice/sample.wav python tutorial/convo_voice.py
"""
import json
import os
import shutil
import sys

import soundfile as sf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ai_voice import hear, load_chatterbox, speak  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
CONVO = os.path.join(HERE, 'convo')
REF = os.environ.get('TUT_AI_REF')
# The assistant's voice: a sample of it (TUT_LUMI_REF), or Chatterbox's own voice.
LUMI_REF = os.environ.get('TUT_LUMI_REF') or None
TAKES = int(os.environ.get('TUT_TAKES', '3'))
# The assistant: warm and bright. The person: their natural pace (a copy of the voice talks slowly,
# so it's eased up a little).
STYLE = {
    'lumi': dict(exaggeration=0.55, pace=0.5, tempo=0.95, pause=0.3),
    'you': dict(exaggeration=0.5, pace=0.5, tempo=float(os.environ.get('TUT_YOU_TEMPO', '1.12')), pause=0.25),
}
TARGET_WPM = {'lumi': 170, 'you': 150}


def main():
    if not REF:
        sys.exit("Set TUT_AI_REF to a clean sample of the narrator's voice (10-20 seconds).")
    only = os.environ.get('TUT_ONLY')
    spec = json.load(open(os.path.join(CONVO, 'lines.json')))['lines']
    lines = [(i, l) for i, l in enumerate(spec) if not only or l['id'] in only.split(',')]
    tts = load_chatterbox()
    takes_dir = os.path.join(CONVO, 'takes')
    os.makedirs(takes_dir, exist_ok=True)
    for i, line in lines:
        who, text = line['who'], line['text']
        best = None
        for take in range(TAKES):
            dest = os.path.join(takes_dir, f"{line['id']}-{take}.wav")
            seconds = speak(tts, line.get('say', text), dest, ref=REF if who == 'you' else LUMI_REF, pad=0.12, seed=11 + i * 10 + take, split=False, **STYLE[who])
            understood, wpm, heard = hear(*sf.read(dest, dtype='float32'), text)
            score = understood - abs(wpm - TARGET_WPM[who]) / 400
            print(f"   {line['id']} take {take}: {seconds:.1f}s, {understood:.0%} understood, {wpm:.0f} wpm: {heard}", flush=True)
            if best is None or score > best[0]:
                best = (score, dest, seconds, understood)
            if understood == 1 and abs(wpm - TARGET_WPM[who]) < 30:
                break  # good enough: no need for more takes
        shutil.copy(best[1], os.path.join(CONVO, f"{line['id']}.wav"))
        print(f"{line['id']} ({who}): {best[2]:.1f}s, {best[3]:.0%} understood  {text}", flush=True)


if __name__ == '__main__':
    main()
