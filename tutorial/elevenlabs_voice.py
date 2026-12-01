"""
Voices the tutorial with ElevenLabs: the narrator (and Ada's lines to the assistant) in one voice,
the assistant (Lumi) in another.

    ELEVENLABS_API_KEY=... python tutorial/elevenlabs_voice.py
    TUT_VOICE_DIR=voice-el python tutorial/align_voice.py
    TUT_VOICE_DIR=voice-el TUT_OUT=tutorial/out-el node tutorial/record.mjs
    TUT_VOICE=tutorial/voice-el TUT_OUT=tutorial/out-el TUT_VOICE_CLEAN=studio \\
      TUT_MUSIC=tutorial/music/bed.wav node tutorial/assemble.mjs

Writes tutorial/voice-el/raw/NN.mp3 (one per chapter, from NARRATION.md) and tutorial/convo/<id>.wav
(the chapter 8 conversation, from convo/lines.json). Clips that already exist are kept, so a re-run
only spends characters on what's missing (delete a clip to redo it; TUT_ONLY=03,l2 to limit).
The voices must be in your ElevenLabs "My voices" (add them from the Voice Library first).
"""
import json
import os
import subprocess
import sys
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from align_voice import script  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'voice-el', 'raw')
CONVO = os.path.join(HERE, 'convo')
NARRATOR = os.environ.get('TUT_EL_NARRATOR', '8dvhVJc85Oy9HBPo11aI')  # Daniel: young, deep, African
ASSISTANT = os.environ.get('TUT_EL_ASSISTANT', 'vDyhpISvKaEsK9QtEFlO')  # Dolamade: clear, steady, calm
MODEL = os.environ.get('TUT_EL_MODEL', 'eleven_multilingual_v2')
KEY = os.environ.get('ELEVENLABS_API_KEY', 'proxy-injected')  # a network proxy may add the real key


def tts(voice, text, dest, *, stability=0.5, style=0.15):
    body = json.dumps({
        'text': text,
        'model_id': MODEL,
        'voice_settings': {'stability': stability, 'similarity_boost': 0.8, 'style': style, 'use_speaker_boost': True},
    }).encode()
    req = urllib.request.Request(
        f'https://api.elevenlabs.io/v1/text-to-speech/{voice}?output_format=mp3_44100_128',
        data=body, headers={'xi-api-key': KEY, 'content-type': 'application/json', 'accept': 'audio/mpeg'})
    with urllib.request.urlopen(req, timeout=180) as res:
        data = res.read()
    if dest.endswith('.wav'):
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'mp3', '-i', '-', '-ar', '48000', '-ac', '1', dest], input=data, check=True)
    else:
        open(dest, 'wb').write(data)


def main():
    only = os.environ.get('TUT_ONLY', '').split(',') if os.environ.get('TUT_ONLY') else None
    os.makedirs(OUT, exist_ok=True)
    texts = script()
    texts.pop('05', None)  # the team-member chapters (m1, m2) replace it
    for chapter, text in texts.items():
        dest = os.path.join(OUT, f'{chapter}.mp3')
        if (only and chapter not in only) or (not only and os.path.exists(dest)):
            continue
        tts(NARRATOR, text, dest)
        print(f'{chapter}: {len(text)} characters', flush=True)
    for line in json.load(open(os.path.join(CONVO, 'lines.json')))['lines']:
        dest = os.path.join(CONVO, f"{line['id']}.wav")
        if (only and line['id'] not in only) or (not only and os.path.exists(dest)):
            continue
        # Lumi is a little livelier; the narrator, talking to it, stays himself.
        tts(ASSISTANT if line['who'] == 'lumi' else NARRATOR, line['text'], dest, style=0.3 if line['who'] == 'lumi' else 0.15)
        print(f"{line['id']} ({line['who']}): {line['text']}", flush=True)


if __name__ == '__main__':
    main()
