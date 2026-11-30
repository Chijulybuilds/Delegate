// Puts the filmed chapters together into one video, with the narrator's own voice if it's there.
//
// Voice clips go in tutorial/voice/, one per chapter, named by chapter number: 01.m4a, 02.m4a …
// (any common audio format: m4a, mp3, wav, aac, ogg, opus, webm). For each chapter:
//   - the voice starts where the recorder timed it (or half a second in), cleaned up a little
//     (low rumble cut, background hiss reduced, level evened out);
//   - if the voice runs longer than the picture, the chapter's last frame is held until it ends
//     (or film it slower: TUT_PACE='{"04":1.3}' tutorial/run.sh 04);
//   - chapters without a clip stay silent.
// Writes tutorial/out/delegate-tutorial.mp4 and tutorial/out/timing.md (where each chapter starts).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.TUT_OUT ?? path.join(here, 'out');
const VOICE = process.env.TUT_VOICE ?? path.join(here, 'voice');
const MIXED = path.join(OUT, 'mixed');
fs.mkdirSync(MIXED, { recursive: true });

const manifest = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8'));
const chapters = Object.values(manifest).sort((a, b) => a.id.localeCompare(b.id));
const run = (args) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
const seconds = (file) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim());
const AUDIO = /\.(m4a|mp3|wav|aac|ogg|opus|webm|caf|flac|amr|3gp)$/i;
/** "08.m4a" is the chapter's voice; "08b.m4a", if there is one, is said at the very end of the chapter. */
const voiceFor = (id, suffix = '') => {
  if (!fs.existsSync(VOICE)) return null;
  const hit = fs.readdirSync(VOICE).find((f) => AUDIO.test(f) && f.replace(AUDIO, '').replace(/[^0-9a-z]+.*$/i, '').toLowerCase() === `${id}${suffix}`);
  return hit ? path.join(VOICE, hit) : null;
};

const LEAD = 0.5; // seconds of picture before the voice starts (unless the recorder says otherwise)
const TAIL = 0.7; // seconds of picture after it ends
const parts = [];
const timing = [];
let clock = 0;
for (const ch of chapters) {
  const video = path.join(OUT, ch.file);
  if (!fs.existsSync(video)) continue;
  const picture = seconds(video);
  const voice = voiceFor(ch.id);
  const closing = voiceFor(ch.id, 'b');
  const spoken = voice ? seconds(voice) : 0;
  const closingLength = closing ? seconds(closing) : 0;
  // Chapters filmed in time with the voice (record.mjs) say exactly where the voice goes.
  const lead = ch.voiceAt ?? LEAD;
  let length = Math.max(picture, voice ? lead + spoken + TAIL : 0);
  // The closing line goes where the recorder put it; otherwise it ends with the chapter, never over the first line.
  const closingAt = closing ? (ch.closingAt ?? Math.max(picture - TAIL - closingLength, voice ? lead + spoken + 0.4 : lead)) : 0;
  if (closing) length = Math.max(length, closingAt + closingLength + TAIL);
  const out = path.join(MIXED, `${ch.id}.mp4`);
  const hold = Math.max(0, length - picture);
  const v = hold > 0.01 ? `[0:v]tpad=stop_mode=clone:stop_duration=${hold.toFixed(3)}[v]` : '[0:v]null[v]';
  const clean = 'highpass=f=80,afftdn=nf=-25,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,aformat=channel_layouts=stereo';
  if (voice || closing) {
    const inputs = [];
    const chains = [];
    const labels = [];
    for (const [file, at] of [[voice, lead], [closing, closingAt]]) {
      if (!file) continue;
      inputs.push('-i', file);
      const n = inputs.length / 2;
      // Each clip is padded to exactly the chapter's length, so mixing always has a clear end.
      chains.push(`[${n}:a]${clean},adelay=${Math.round(at * 1000)}:all=1,apad=whole_dur=${length.toFixed(3)}[a${n}]`);
      labels.push(`[a${n}]`);
    }
    const mix = labels.length > 1 ? `${labels.join('')}amix=inputs=${labels.length}:duration=first:normalize=0[a]` : `${labels[0]}anull[a]`;
    // The soundtrack is made on its own first (mixing it in the same pass as the picture can cut it short).
    const track = path.join(MIXED, `${ch.id}.wav`);
    run([...inputs, '-filter_complex', `${chains.join(';').replaceAll(/\[(\d+):a\]/g, (_, n) => `[${Number(n) - 1}:a]`)};${mix}`, '-map', '[a]', '-t', length.toFixed(3), '-ar', '48000', '-ac', '2', track]);
    run(['-i', video, '-i', track, '-filter_complex', v, '-map', '[v]', '-map', '1:a', '-t', length.toFixed(3), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', out]);
  } else {
    run(['-i', video, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-filter_complex', v, '-map', '[v]', '-map', '1:a', '-t', length.toFixed(3), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', out]);
  }
  parts.push(out);
  const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  timing.push(`| ${ch.id} | ${ch.name} | ${mmss(clock)} | ${length.toFixed(1)}s | ${voice || closing ? `${[voice, closing].filter(Boolean).map((f) => path.basename(f)).join(' + ')} (${(spoken + closingLength).toFixed(1)}s${hold > 0.01 ? `, last frame held ${hold.toFixed(1)}s` : ''})` : 'no voice yet'} |`);
  clock += length;
}

const list = path.join(MIXED, 'list.txt');
fs.writeFileSync(list, parts.map((p) => `file '${p}'`).join('\n'));
const final = path.join(OUT, 'delegate-tutorial.mp4');
run(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', final]);
fs.writeFileSync(
  path.join(OUT, 'timing.md'),
  `# Tutorial timing\n\nTotal: ${Math.floor(clock / 60)}:${String(Math.round(clock % 60)).padStart(2, '0')}\n\n| Chapter | Name | Starts at | Length | Voice |\n|---|---|---|---|---|\n${timing.join('\n')}\n`,
);
console.log(`✓ ${final} (${Math.floor(clock / 60)}:${String(Math.round(clock % 60)).padStart(2, '0')})`);
