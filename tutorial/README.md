# The Delegate tutorial video

A 7–8 minute walkthrough of the whole app for beta testers, filmed from the real app (not mock-ups)
and narrated in your own voice.

| File | What it is |
|---|---|
| `NARRATION.md` | What to say in each chapter, and how to record it on your phone |
| `record.mjs` | Films the 14 chapters (intro, 12 chapters, closing) at 1920×1080 |
| `assemble.mjs` | Joins the chapters and lays your voice clips over them |
| `intro.html`, `outro.html` | The animated opening and closing |
| `overlay.js` | The cursor, chapter titles and callouts drawn on top while filming |
| `mock-gemini.mjs` | Plays the scripted voice-assistant conversation for chapter 8 |
| `voice/` | Your voice clips go here: `00.m4a` … `13.m4a`, plus `08b.m4a` |
| `out/` | The result (not saved in git): `delegate-tutorial.mp4` and `timing.md` |

## Making the video

```bash
npm run build
tutorial/run.sh
```

That starts a sample workspace on port 4100 (with a stand-in for the voice service on 4199), films
every chapter, and writes `tutorial/out/delegate-tutorial.mp4`. Needs `ffmpeg`.

- Film some chapters again: `tutorial/run.sh 04 05` (the others are rehearsed quickly so the board
  is in the right state).
- A chapter too fast for your voice: `TUT_PACE='{"04":1.3}' tutorial/run.sh 04` films it 30% slower.
  (Without that, the last frame is simply held until you finish speaking.)
- Add or change voice clips, then just put the video together again: `node tutorial/assemble.mjs`.

Your clips are cleaned up a little as they go in: low rumble cut, background hiss reduced, and the
level evened out so every chapter sounds the same.
