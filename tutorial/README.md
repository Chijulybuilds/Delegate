# The Delegate tutorial video

A six-and-a-half-minute walkthrough of the whole app for beta testers, filmed from the real app (not mock-ups)
and narrated in your own voice.

| File | What it is |
|---|---|
| `NARRATION.md` | What to say in each chapter, and how to record it on your phone |
| `record.mjs` | Films the 14 chapters (intro, 12 chapters, closing) at 1920×1080 |
| `align_voice.py` | Lines your recordings up with the script, word by word, and trims their silences |
| `ai_voice.py` | Narrates the same script with a free AI voice (Kokoro), for the second version |
| `assemble.mjs` | Joins the chapters and lays your voice clips over them |
| `intro.html`, `outro.html` | The animated opening and closing |
| `overlay.js` | The cursor, chapter titles and callouts drawn on top while filming |
| `mock-gemini.mjs` | Plays the scripted voice-assistant conversation for chapter 8 |
| `voice/raw/` | Your recordings, as you made them: `00.aac` … `13.aac`, plus `08b.aac` (not saved in git) |
| `voice/alignment.json` | When each word is said in each (trimmed) clip |
| `out/` | The result (not saved in git): `delegate-tutorial.mp4` and `timing.md` |

## Making the video with your voice

```bash
pip install pocketsphinx
python tutorial/align_voice.py
npm run build
tutorial/run.sh
```

`align_voice.py` finds when each word of the script is said in each recording (offline, with
PocketSphinx) and trims the silence around it. `run.sh` then films every chapter in time with
those words: a button is clicked as you name it, a callout appears as you describe it, and each
chapter ends just after you finish speaking. Re-record a chapter, run both again, and only the
timing of that chapter changes.

## The AI-voice version

The same tutorial narrated by Kokoro (free, open source, Apache 2.0), a warm American voice
("af_heart"). It's filmed to that voice's own timing, into `tutorial/out-ai/`:

```bash
pip install kokoro-onnx soundfile pocketsphinx
python tutorial/ai_voice.py
TUT_VOICE_DIR=voice-ai python tutorial/align_voice.py
TUT_VOICE_DIR=voice-ai TUT_OUT=tutorial/out-ai node tutorial/record.mjs
TUT_VOICE=tutorial/voice-ai TUT_OUT=tutorial/out-ai TUT_VOICE_CLEAN=studio node tutorial/assemble.mjs
```

The model downloads once from Hugging Face into `tutorial/models/`. Another voice:
`TUT_AI_VOICE=am_michael` (male), `bm_george` (British male), `af_bella`, `bf_emma`; slower or faster:
`TUT_AI_SPEED=0.9`.

## Making the video without a voice

```bash
npm run build
tutorial/run.sh
```

That starts a sample workspace on port 4100 (with a stand-in for the voice service on 4199), films
every chapter, and writes `tutorial/out/delegate-tutorial.mp4`. Needs `ffmpeg`.

- Film some chapters again: `tutorial/run.sh 04 05` (the others are rehearsed quickly so the board
  is in the right state).
- Changed a recording? Run `python tutorial/align_voice.py`, then film that chapter again
  (`tutorial/run.sh 04`) so the picture follows the new timing.
- Only the sound changed (same words, same pace)? `node tutorial/assemble.mjs` is enough.

Your clips are cleaned as they go in, without changing your voice: wind and rumble below 80 Hz cut,
mouth clicks removed, background hiss and air noise taken right down, breaths between phrases
softened, a touch of clarity, loud and soft words evened out, and every chapter set to the same
loudness (-14 LUFS, what YouTube and most players expect). See `VOICE_CHAIN` in `assemble.mjs`.
