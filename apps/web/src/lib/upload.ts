import { api, ApiError } from './api';

interface Plan {
  videoId: string;
  uploadId: string;
  partSize: number;
  done: number[];
  parts: { number: number; url: string }[];
}
export interface UploadInput {
  file: File;
  caption: string;
  visibility: 'PUBLIC' | 'PREMIUM';
}

function putPart(
  url: string,
  body: Blob,
  onProgress: (sent: number) => void,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest();
    x.open('PUT', url);
    x.upload.onprogress = (e) => onProgress(e.loaded);
    x.onload = () =>
      x.status < 300 ? ok() : no(new ApiError(x.status, 'PART', 'Part of the video did not upload'));
    x.onerror = () => no(new ApiError(0, 'OFFLINE', 'The connection dropped'));
    x.onabort = () => no(new DOMException('Stopped', 'AbortError'));
    signal.addEventListener('abort', () => x.abort(), { once: true });
    x.send(body);
  });
}

/** Upload in parts straight to storage. The same file picks up where it stopped, even after a reload. */
export async function uploadVideo(
  { file, caption, visibility }: UploadInput,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<string> {
  if (!crypto.subtle) throw new Error('Uploads need a secure (https) page, or localhost.');
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const memory = `upload:${sha256}`;
  const previous = localStorage.getItem(memory);
  let plan = previous ? await api<Plan>(`/videos/upload/${previous}`, { signal }).catch(() => null) : null;
  if (plan) await api(`/videos/${plan.videoId}`, { method: 'PATCH', body: { caption, visibility } });
  plan ??= await api<Plan>('/videos/upload/initiate', {
    body: { fileName: file.name, sizeBytes: file.size, sha256, caption, visibility },
    signal,
  });
  localStorage.setItem(memory, plan.uploadId);

  const { partSize, uploadId, videoId } = plan;
  const sizeOf = (n: number) => Math.min(partSize, file.size - (n - 1) * partSize);
  const sent = new Map(plan.done.map((n) => [n, sizeOf(n)]));
  const show = () => onProgress(Math.min(1, [...sent.values()].reduce((a, b) => a + b, 0) / file.size));
  const queue = plan.parts.filter((p) => !plan.done.includes(p.number));
  show();
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      for (let part = queue.shift(); part; part = queue.shift()) {
        const { number, url } = part;
        const body = file.slice((number - 1) * partSize, number * partSize);
        for (let attempt = 1; ; attempt++) {
          try {
            await putPart(url, body, (n) => (sent.set(number, n), show()), signal);
            break;
          } catch (e) {
            if (signal.aborted || attempt >= 5) throw e;
            await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
          }
        }
        sent.set(number, sizeOf(number));
        show();
      }
    }),
  );
  await api('/videos/upload/complete', { body: { uploadId }, signal });
  localStorage.removeItem(memory);
  return videoId;
}

/** Captions for a batch: file name, caption, visibility. Quoted fields may contain commas. */
export function parseCaptions(csv: string) {
  const out = new Map<string, { caption: string; visibility: 'PUBLIC' | 'PREMIUM' }>();
  for (const line of csv.split(/\r?\n/)) {
    const cells = [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) =>
      (m[1] ?? m[2] ?? '').replaceAll('""', '"').trim(),
    );
    if (cells[0])
      out.set(cells[0].toLowerCase(), {
        caption: cells[1] ?? '',
        visibility: /premium/i.test(cells[2] ?? '') ? 'PREMIUM' : 'PUBLIC',
      });
  }
  return out;
}
