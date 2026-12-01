"""
Voices the voice-assistant conversation of chapter 8 (convo/lines.json), so it's heard, not only
read: the assistant ("lumi" lines) in Chatterbox's own voice, and the person ("you" lines) in a copy
of the narrator's voice, made from a clean sample of it (TUT_AI_REF; see ai_voice.py). Writes
tutorial/convo/<id>.wav. mock-gemini.mjs then plays each line for exactly that long, and the
recorder notes when each was said so assemble.mjs can put the sound in the right place.

    TUT_AI_REF=tutorial/voice/clean/sample.wav python tutorial/convo_voice.py
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ai_voice import load_chatterbox, speak  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
CONVO = os.path.join(HERE, 'convo')
REF = os.environ.get('TUT_AI_REF')
# The assistant: warm and bright, a touch quicker than a narrator. The person: their natural pace.
STYLE = {
    'lumi': dict(exaggeration=0.6, pace=0.4, tempo=0.86, pause=0.3),
    'you': dict(exaggeration=0.5, pace=0.5, tempo=float(os.environ.get('TUT_YOU_TEMPO', '1.15')), pause=0.25),
}


def main():
    if not REF:
        sys.exit('Set TUT_AI_REF to a clean sample of the narrator\'s voice (10-20 seconds).')
    only = os.environ.get('TUT_ONLY')
    lines = [l for l in json.load(open(os.path.join(CONVO, 'lines.json')))['lines'] if not only or l['id'] in only.split(',')]
    tts = load_chatterbox()
    for i, line in enumerate(lines):
        dest = os.path.join(CONVO, f"{line['id']}.wav")
        seconds = speak(tts, line.get('say', line['text']), dest, ref=REF if line['who'] == 'you' else None, pad=0.12, seed=11 + i, **STYLE[line['who']])
        print(f"{line['id']} ({line['who']}): {seconds:.1f}s  {line['text']}", flush=True)


if __name__ == '__main__':
    main()
