import type { AppConfig } from '@kreator/config';
import { LocalStorage } from './local.js';
import { S3Storage } from './s3.js';

export type Bucket = 'uploads' | 'media';
export const PART_SIZE = 8 * 1024 * 1024;

export interface UploadPart {
  number: number;
  url: string;
}
export interface PlaybackCookie {
  name: string;
  value: string;
  path: string;
  domain?: string;
}
export interface PlaybackGrant {
  manifestUrl: string;
  cookies: PlaybackCookie[];
  expiresAt: Date;
}

/** Everything the platform needs from an object store and CDN. */
export interface Storage {
  createUpload(key: string): Promise<string>;
  signParts(key: string, ref: string, sizeBytes: number): Promise<UploadPart[]>;
  /** Part numbers already stored, so an interrupted upload can resume. */
  listParts(key: string, ref: string): Promise<number[]>;
  /** Join the parts and return the stored size. */
  completeUpload(key: string, ref: string): Promise<number>;
  signSmallPut(key: string): Promise<string>;
  readSmall(bucket: Bucket, key: string, maxBytes: number): Promise<Buffer>;
  download(bucket: Bucket, key: string, file: string): Promise<void>;
  putFile(bucket: Bucket, key: string, file: string, contentType: string): Promise<void>;
  putBuffer(bucket: Bucket, key: string, body: Buffer, contentType: string): Promise<void>;
  deletePrefix(bucket: Bucket, prefix: string): Promise<void>;
  /** URL for objects anyone may load: posters and avatars. */
  publicUrl(key: string): string;
  /** Short-lived access to one asset version. */
  grantPlayback(prefix: string, ttlSeconds: number): PlaybackGrant;
}

export function createStorage(config: AppConfig): Storage {
  return config.STORAGE_DRIVER === 's3' ? new S3Storage(config) : new LocalStorage(config);
}

export function partCount(sizeBytes: number) {
  return Math.max(1, Math.ceil(sizeBytes / PART_SIZE));
}
