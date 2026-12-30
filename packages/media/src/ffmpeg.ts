import { spawn } from 'node:child_process';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

/** A problem with the file itself. Retrying cannot help, and the message is safe to show. */
export class RejectedMedia extends Error {}

export function run(
  cmd: 'ffmpeg' | 'ffprobe',
  args: string[],
  timeoutMs = 15 * 60_000,
  cwd?: string,
): Promise<string> {
  return new Promise((done, fail) => {
    const p = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err = (err + d).slice(-4000)));
    p.on('error', (e) => (clearTimeout(timer), fail(e)));
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) done(out);
      else fail(new Error(`${cmd} exited with ${code}: ${err.trim().split('\n').slice(-4).join(' | ')}`));
    });
  });
}

// Never let a crafted file make ffmpeg open other files or network addresses.
const SAFE_INPUT = ['-protocol_whitelist', 'file,pipe'];

export interface SourceInfo {
  width: number;
  height: number;
  durationMs: number;
  hasAudio: boolean;
  fps: number;
}
export interface SourceLimits {
  minSec: number;
  maxSec: number;
  maxWidth: number;
  maxHeight: number;
}
export const DEFAULT_LIMITS: SourceLimits = { minSec: 10, maxSec: 180, maxWidth: 1080, maxHeight: 1920 };

const VIDEO_CODECS = new Set(['h264', 'hevc', 'vp9', 'av1', 'mpeg4']);
const AUDIO_CODECS = new Set(['aac', 'mp3', 'opus', 'ac3', 'pcm_s16le', 'alac']);

/** Check the container by its bytes. The file name and browser type are never trusted. */
export async function sniffContainer(file: string): Promise<'mp4' | null> {
  const fh = await open(file);
  try {
    const { buffer, bytesRead } = await fh.read(Buffer.alloc(12), 0, 12, 0);
    return bytesRead === 12 && buffer.toString('latin1', 4, 8) === 'ftyp' ? 'mp4' : null;
  } finally {
    await fh.close();
  }
}

interface ProbeStream {
  codec_type: string;
  codec_name: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  side_data_list?: { rotation?: number }[];
}

export async function inspectSource(file: string, limits = DEFAULT_LIMITS): Promise<SourceInfo> {
  if (!(await sniffContainer(file)))
    throw new RejectedMedia('This is not an MP4 or MOV video. Export it as MP4 and try again.');
  let probe: { streams: ProbeStream[]; format: { duration?: string } };
  try {
    probe = JSON.parse(
      await run(
        'ffprobe',
        ['-v', 'error', ...SAFE_INPUT, '-show_streams', '-show_format', '-of', 'json', file],
        60_000,
      ),
    );
  } catch {
    throw new RejectedMedia('The video file is damaged and cannot be read. Export it again and re-upload.');
  }
  const video = probe.streams?.find((s) => s.codec_type === 'video');
  const audio = probe.streams?.find((s) => s.codec_type === 'audio');
  if (!video?.width || !video.height) throw new RejectedMedia('The file has no video track.');
  if (!VIDEO_CODECS.has(video.codec_name))
    throw new RejectedMedia(`The video codec "${video.codec_name}" is not supported. Use H.264.`);
  if (audio && !AUDIO_CODECS.has(audio.codec_name))
    throw new RejectedMedia(`The audio codec "${audio.codec_name}" is not supported. Use AAC.`);

  const rotation = Math.abs(video.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0) % 180;
  const [width, height] = rotation === 90 ? [video.height, video.width] : [video.width, video.height];
  const duration = Number(probe.format.duration);
  if (!Number.isFinite(duration))
    throw new RejectedMedia('The video length could not be read. Export it again and re-upload.');
  if (duration < limits.minSec - 0.1)
    throw new RejectedMedia(
      `The video is ${duration.toFixed(1)} seconds long. Reels must be at least ${limits.minSec} seconds.`,
    );
  if (duration > limits.maxSec + 0.5)
    throw new RejectedMedia(
      `The video is ${Math.round(duration)} seconds long. Reels can be up to ${limits.maxSec} seconds.`,
    );
  const ratio = width / height;
  if (ratio < 0.5 || ratio > 0.6)
    throw new RejectedMedia(
      `The video is ${width}×${height}. Reels must be portrait 9:16, such as 1080×1920.`,
    );
  if (width > limits.maxWidth || height > limits.maxHeight)
    throw new RejectedMedia(
      `The video is ${width}×${height}. Export it at ${limits.maxWidth}×${limits.maxHeight} or smaller.`,
    );
  if (width < 180) throw new RejectedMedia(`The video is only ${width} pixels wide. Use at least 360×640.`);
  const [n = 30, d = 1] = (video.avg_frame_rate ?? '30/1').split('/').map(Number);
  return {
    width,
    height,
    durationMs: Math.round(duration * 1000),
    hasAudio: Boolean(audio),
    fps: d ? n / d : 30,
  };
}

export interface Rendition {
  name: string;
  width: number;
  height: number;
  kbps: number;
}
const SEGMENT_SECONDS = 4;

/** One ffmpeg pass for every rendition, with keyframes on the same clock so players can switch. */
export async function transcodeHls(
  file: string,
  outDir: string,
  info: SourceInfo,
  renditions: Rendition[],
  threads = 0,
) {
  const fps = Math.min(30, info.fps || 30);
  const split = renditions.map((_, i) => `[s${i}]`).join('');
  const scales = renditions.map(
    (r, i) => `[s${i}]scale=${r.width}:${r.height}:flags=lanczos,setsar=1[v${i}]`,
  );
  const args = ['-y', '-v', 'error', ...SAFE_INPUT, '-i', file];
  if (!info.hasAudio) args.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
  args.push(
    '-filter_complex',
    [`[0:v:0]fps=${fps},format=yuv420p,split=${renditions.length}${split}`, ...scales].join(';'),
  );
  renditions.forEach((r, i) => {
    args.push('-map', `[v${i}]`, '-map', info.hasAudio ? '0:a:0' : '1:a:0');
    args.push(
      `-b:v:${i}`,
      `${r.kbps}k`,
      `-maxrate:v:${i}`,
      `${Math.round(r.kbps * 1.2)}k`,
      `-bufsize:v:${i}`,
      `${r.kbps * 2}k`,
    );
  });
  args.push(
    ...['-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-sc_threshold', '0'],
    ...[
      '-force_key_frames',
      'expr:gte(t,n_forced*2)',
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      '-ac',
      '2',
      '-ar',
      '48000',
    ],
    ...['-t', String(info.durationMs / 1000), '-map_metadata', '-1', '-threads', String(threads)],
    ...[
      '-f',
      'hls',
      '-hls_time',
      String(SEGMENT_SECONDS),
      '-hls_playlist_type',
      'vod',
      '-hls_flags',
      'independent_segments',
    ],
    ...['-hls_segment_filename', '%v/seg_%03d.ts', '-master_pl_name', 'master.m3u8'],
    ...[
      '-var_stream_map',
      renditions.map((r, i) => `v:${i},a:${i},name:${r.name}`).join(' '),
      '%v/index.m3u8',
    ],
  );
  await run('ffmpeg', args, undefined, outDir);
}

/** Posters: a clear one, and a heavily blurred one for viewers who have not subscribed. */
export async function makePosters(file: string, outDir: string, info: SourceInfo) {
  const at = String(Math.min(1, info.durationMs / 2000));
  const w = Math.min(720, info.width - (info.width % 2));
  await run('ffmpeg', [
    ...['-y', '-v', 'error', ...SAFE_INPUT, '-ss', at, '-i', file, '-filter_complex'],
    `[0:v]split[a][b];[a]scale=${w}:-2[c];[b]scale=24:-2,gblur=sigma=2,scale=360:-2:flags=bicubic[l]`,
    ...['-map', '[c]', '-frames:v', '1', '-c:v', 'libwebp', '-quality', '80', join(outDir, 'poster.webp')],
    ...['-map', '[l]', '-frames:v', '1', '-c:v', 'libwebp', '-quality', '70', join(outDir, 'locked.webp')],
  ]);
}

/** Refuse to publish output that a player could choke on. */
export async function verifyHls(dir: string, info: SourceInfo, renditions: Rendition[]) {
  const master = await readFile(join(dir, 'master.m3u8'), 'utf8');
  const variants = master
    .split('\n')
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.trim());
  if (variants.length !== renditions.length)
    throw new Error(`master playlist lists ${variants.length} of ${renditions.length} renditions`);
  const timelines: string[] = [];
  for (const r of renditions) {
    if (!variants.includes(`${r.name}/index.m3u8`))
      throw new Error(`${r.name} is missing from the master playlist`);
    const text = await readFile(join(dir, r.name, 'index.m3u8'), 'utf8');
    if (!text.includes('#EXT-X-ENDLIST')) throw new Error(`${r.name} playlist is not finished`);
    const lengths = [...text.matchAll(/#EXTINF:([\d.]+)/g)].map((m) => Number(m[1]));
    const segments = text.split('\n').filter((l) => l.trim().endsWith('.ts'));
    const onDisk = (await readdir(join(dir, r.name))).filter((f) => f.endsWith('.ts'));
    if (!segments.length || segments.length !== onDisk.length)
      throw new Error(`${r.name} has missing segments`);
    for (const s of segments)
      if ((await stat(join(dir, r.name, s.trim()))).size === 0)
        throw new Error(`${r.name} has an empty segment`);
    const total = lengths.reduce((a, b) => a + b, 0) * 1000;
    if (Math.abs(total - info.durationMs) > 1000)
      throw new Error(`${r.name} lasts ${total}ms, expected ${info.durationMs}ms`);
    timelines.push(lengths.map((n) => n.toFixed(1)).join(','));
    const probe = JSON.parse(
      await run(
        'ffprobe',
        ['-v', 'error', '-show_streams', '-of', 'json', join(dir, r.name, segments[0]!.trim())],
        60_000,
      ),
    ) as { streams: ProbeStream[] };
    const v = probe.streams.find((s) => s.codec_type === 'video');
    if (v?.width !== r.width || v.height !== r.height)
      throw new Error(`${r.name} is ${v?.width}x${v?.height}, expected ${r.width}x${r.height}`);
    if (!probe.streams.some((s) => s.codec_type === 'audio')) throw new Error(`${r.name} has no audio track`);
  }
  if (new Set(timelines).size !== 1)
    throw new Error('renditions are not aligned, so quality switching would stutter');
}
