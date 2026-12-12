// Puts the filmed chapters together into one video, with the narrator's own voice if it's there.
//
// Voice clips go in tutorial/voice/, one per chapter, named by chapter number: 01.m4a, 02.m4a …
// (any common audio format: m4a, mp3, wav, aac, ogg, opus, webm). For each chapter:
//   - the voice starts where the recorder timed it (or half a second in), cleaned (see VOICE_CHAIN:
//     wind, hiss and clicks out, the same voice, louder and even);
//   - if the voice runs longer than the picture, the chapter's last frame is held until it ends
//     (or film it slower: TUT_PACE='{"04":1.3}' tutorial/run.sh 04);
//   - chapters without a clip stay silent.
// Writes tutorial/out/delegate-tutorial.mp4 and tutorial/out/timing.md (where each chapter starts).
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(process.env.TUT_OUT ?? path.join(here, 'out'));
const VOICE = path.resolve(process.env.TUT_VOICE ?? path.join(here, 'voice'));
const MIXED = path.join(OUT, 'mixed');
fs.mkdirSync(MIXED, { recursive: true });

const manifest = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8'));
const chapters = Object.values(manifest).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id));
const run = (args) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
const seconds = (file) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim());
const AUDIO = /\.(m4a|mp3|wav|aac|ogg|opus|webm|caf|flac|amr|3gp)$/i;
/** "08.m4a" is the chapter's voice; "08b.m4a", if there is one, is said at the very end of the chapter. */
const voiceFor = (id, suffix = '') => {
  if (!fs.existsSync(VOICE)) return null;
  const hit = fs.readdirSync(VOICE).find((f) => AUDIO.test(f) && f.replace(AUDIO, '').replace(/[^0-9a-z]+.*$/i, '').toLowerCase() === `${id}${suffix}`);
  return hit ? path.join(VOICE, hit) : null;
};

/**
 * Cleans a voice recording without changing the voice: rumble and wind below 80 Hz cut, mouth
 * clicks removed, background hiss and air noise taken down (two gentle passes rather than one
 * hard one, which would sound watery), breaths between phrases softened, a little less boom and
 * a little more clarity, loud and soft words brought closer together, then set to -14 LUFS (the
 * level YouTube and most players use) with the peaks held below -1 dB.
 */
const VOICE_CHAIN = [
  'aformat=channel_layouts=mono',
  'aresample=48000',
  'highpass=f=80:poles=2',
  'highpass=f=80:poles=2',
  'adeclick=w=55:o=75',
  'afftdn=nr=20:nf=-60:tn=1',
  'anlmdn=s=0.0003:p=0.002:r=0.006',
  'agate=threshold=0.0032:ratio=3:range=0.25:attack=10:release=250',
  'equalizer=f=200:t=q:w=1:g=-1.5',
  'equalizer=f=3500:t=q:w=1.2:g=2',
  'deesser=i=0.3',
  'acompressor=threshold=-22dB:ratio=3:attack=8:release=150:makeup=2:knee=4',
].join(',');
/** A synthetic voice is already clean: it only needs the same loudness as everything else. */
const STUDIO_CHAIN = ['aformat=channel_layouts=mono', 'aresample=48000', 'acompressor=threshold=-20dB:ratio=2:attack=10:release=200:makeup=1:knee=4'].join(',');
/**
 * For clips already studio-cleaned by enhance_voice.py (TUT_VOICE=tutorial/voice/clean): no more
 * noise reduction, just a broadcast finish: a little less boxiness, more presence and air, softer
 * "s" sounds, and loud and soft words brought closer together.
 */
const POLISH_CHAIN = [
  'aformat=channel_layouts=mono',
  'aresample=48000',
  'highpass=f=70:poles=2',
  'equalizer=f=180:t=q:w=1:g=-1.5',
  'equalizer=f=3500:t=q:w=1.2:g=2',
  'treble=g=1.5:f=10000',
  'deesser=i=0.35',
  'acompressor=threshold=-21dB:ratio=3:attack=6:release=120:makeup=2:knee=4',
].join(',');
const CHAIN = { studio: STUDIO_CHAIN, polish: POLISH_CHAIN }[process.env.TUT_VOICE_CLEAN] ?? VOICE_CHAIN;
const TARGET_LUFS = -14;
const cleaned = new Map();
function cleanVoice(file, chain = CHAIN) {
  if (cleaned.has(file)) return cleaned.get(file);
  // Measured as it will be heard: in stereo (a mono measurement reads up to 3 dB quieter).
  const measure = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-i', file, '-af', `${chain},aformat=channel_layouts=stereo,ebur128=framelog=quiet`, '-f', 'null', '-'], { encoding: 'utf8' });
  const loudness = Number((measure.stderr.match(/^\s+I:\s+(-?[\d.]+) LUFS/gm) ?? []).pop()?.match(/-?[\d.]+/)?.[0]);
  if (!Number.isFinite(loudness)) throw new Error(`couldn't measure the loudness of ${file}`);
  // The limiter shaves the loudest peaks, which costs a little loudness: aim slightly above the target.
  const synthetic = chain === STUDIO_CHAIN;
  const gain = TARGET_LUFS - loudness + (synthetic ? 0 : 0.4);
  const out = path.join(MIXED, `voice-${path.basename(file).replace(AUDIO, '')}.wav`);
  run(['-i', file, '-af', `${chain},volume=${gain.toFixed(2)}dB,alimiter=limit=${synthetic ? 0.84 : 0.891}:attack=4:release=60:level=false`, '-ar', '48000', '-ac', '2', out]);
  cleaned.set(file, out);
  return out;
}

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
  // Other voices heard in the chapter (the assistant conversation), where the recorder noted them.
  const sounds = (ch.sounds ?? []).map((s) => ({ file: path.resolve(here, s.file), at: s.at })).filter((s) => fs.existsSync(s.file));
  for (const s of sounds) length = Math.max(length, s.at + seconds(s.file) + TAIL);
  const out = path.join(MIXED, `${ch.id}.mp4`);
  const hold = Math.max(0, length - picture);
  const v = hold > 0.01 ? `[0:v]tpad=stop_mode=clone:stop_duration=${hold.toFixed(3)}[v]` : '[0:v]null[v]';
  if (voice || closing || sounds.length) {
    const inputs = [];
    const chains = [];
    const labels = [];
    const clips = [[voice, lead, CHAIN], [closing, closingAt, CHAIN], ...sounds.map((s) => [s.file, s.at, STUDIO_CHAIN])];
    for (const [file, at, chain] of clips) {
      if (!file) continue;
      inputs.push('-i', cleanVoice(file, chain));
      const n = inputs.length / 2;
      // Each clip is padded to exactly the chapter's length, so mixing always has a clear end.
      chains.push(`[${n}:a]aformat=channel_layouts=stereo,adelay=${Math.round(at * 1000)}:all=1,apad=whole_dur=${length.toFixed(3)}[a${n}]`);
      labels.push(`[a${n}]`);
    }
    const mix = labels.length > 1 ? `${labels.join('')}amix=inputs=${labels.length}:duration=first:normalize=0[a]` : `${labels[0]}anull[a]`;
    // The soundtrack is made on its own first (mixing it in the same pass as the picture can cut it short).
    const track = path.join(MIXED, `${ch.id}.wav`);
    run([...inputs, '-filter_complex', `${chains.join(';').replaceAll(/\[(\d+):a\]/g, (_, n) => `[${Number(n) - 1}:a]`)};${mix}`, '-map', '[a]', '-t', length.toFixed(3), '-ar', '48000', '-ac', '2', track]);
    run(['-i', video, '-i', track, '-filter_complex', v, '-map', '[v]', '-map', '1:a', '-t', length.toFixed(3), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', out]);
  } else {
    run(['-i', video, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-filter_complex', v, '-map', '[v]', '-map', '1:a', '-t', length.toFixed(3), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', out]);
  }
  parts.push(out);
  const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  timing.push(`| ${ch.id} | ${ch.name} | ${mmss(clock)} | ${length.toFixed(1)}s | ${voice || closing ? `${[voice, closing].filter(Boolean).map((f) => path.basename(f)).join(' + ')} (${(spoken + closingLength).toFixed(1)}s${hold > 0.01 ? `, last frame held ${hold.toFixed(1)}s` : ''})` : 'no voice yet'} |`);
  clock += length;
}

const list = path.join(MIXED, 'list.txt');
fs.writeFileSync(list, parts.map((p) => `file '${p}'`).join('\n'));
const final = path.join(OUT, 'delegate-tutorial.mp4');
const MUSIC = process.env.TUT_MUSIC ? path.resolve(process.env.TUT_MUSIC) : null;
run(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', MUSIC ? path.join(MIXED, 'voice-only.mp4') : final]);

/*
 * Background music (TUT_MUSIC=path/to/track): kept very low under the voice. It's levelled to
 * TUT_MUSIC_LUFS (default -31, about 17 dB under the narration), eased out of the speech band,
 * ducked a further few dB whenever someone speaks, looped if it's shorter than the video, and
 * faded in and out.
 */
if (MUSIC) {
  const total = clock;
  const bedLufs = Number(process.env.TUT_MUSIC_LUFS ?? -31);
  const probe = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-i', MUSIC, '-vn', '-af', 'ebur128=framelog=quiet', '-f', 'null', '-'], { encoding: 'utf8' });
  const musicLufs = Number((probe.stderr.match(/^\s+I:\s+(-?[\d.]+) LUFS/gm) ?? []).pop()?.match(/-?[\d.]+/)?.[0]);
  const gain = (Number.isFinite(musicLufs) ? bedLufs - musicLufs : -20).toFixed(2);
  const voiceTrack = path.join(MIXED, 'voice-only.wav');
  const mixTrack = path.join(MIXED, 'with-music.wav');
  run(['-i', path.join(MIXED, 'voice-only.mp4'), '-vn', '-ar', '48000', '-ac', '2', voiceTrack]);
  const bed = [
    'aresample=48000',
    'aformat=channel_layouts=stereo',
    `atrim=0:${total.toFixed(3)}`,
    'asetpts=N/SR/TB',
    'highpass=f=50',
    'equalizer=f=2600:t=q:w=1.4:g=-5',
    `volume=${gain}dB`,
    'afade=t=in:d=2.5',
    `afade=t=out:st=${Math.max(0, total - 3.5).toFixed(3)}:d=3.5`,
  ].join(',');
  run([
    '-i', voiceTrack,
    '-stream_loop', '-1', '-i', MUSIC,
    '-filter_complex',
    `[1:a]${bed}[m];[0:a]asplit=2[v][key];[m][key]sidechaincompress=threshold=0.02:ratio=4:attack=60:release=700:makeup=1[duck];[v][duck]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.85:level=false[a]`,
    '-map', '[a]', '-t', total.toFixed(3), '-ar', '48000', '-ac', '2', mixTrack,
  ]);
  run(['-i', path.join(MIXED, 'voice-only.mp4'), '-i', mixTrack, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', final]);
  console.log(`  music: ${path.basename(MUSIC)} at ${bedLufs} LUFS under the voice, ducked while it speaks`);
}
fs.writeFileSync(
  path.join(OUT, 'timing.md'),
  `# Tutorial timing\n\nTotal: ${Math.floor(clock / 60)}:${String(Math.round(clock % 60)).padStart(2, '0')}\n\n| Chapter | Name | Starts at | Length | Voice |\n|---|---|---|---|---|\n${timing.join('\n')}\n`,
);
console.log(`✓ ${final} (${Math.floor(clock / 60)}:${String(Math.round(clock % 60)).padStart(2, '0')})`);
