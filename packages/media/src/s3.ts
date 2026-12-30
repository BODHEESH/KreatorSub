import { createReadStream, createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedCookies } from '@aws-sdk/cloudfront-signer';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { AppConfig } from '@kreator/config';
import { partCount, type Bucket, type Storage } from './storage.js';

/** Private S3 buckets, presigned uploads, and CloudFront signed cookies for playback. */
export class S3Storage implements Storage {
  private readonly client: S3Client;

  constructor(private readonly config: AppConfig) {
    this.client = new S3Client({
      region: config.AWS_REGION,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      ...(config.S3_ENDPOINT ? { endpoint: config.S3_ENDPOINT, forcePathStyle: true } : {}),
    });
  }

  private bucket(b: Bucket) {
    return b === 'uploads' ? this.config.S3_UPLOAD_BUCKET! : this.config.S3_MEDIA_BUCKET!;
  }

  async createUpload(key: string) {
    const r = await this.client.send(
      new CreateMultipartUploadCommand({ Bucket: this.bucket('uploads'), Key: key }),
    );
    return r.UploadId!;
  }
  async signParts(key: string, ref: string, sizeBytes: number) {
    return Promise.all(
      Array.from({ length: partCount(sizeBytes) }, async (_, i) => ({
        number: i + 1,
        url: await getSignedUrl(
          this.client,
          new UploadPartCommand({
            Bucket: this.bucket('uploads'),
            Key: key,
            UploadId: ref,
            PartNumber: i + 1,
          }),
          { expiresIn: 6 * 3600 },
        ),
      })),
    );
  }
  private async parts(key: string, ref: string) {
    const r = await this.client.send(
      new ListPartsCommand({ Bucket: this.bucket('uploads'), Key: key, UploadId: ref }),
    );
    return r.Parts ?? []; // 250 MB in 8 MB parts is far below the 1000 per page limit
  }
  async listParts(key: string, ref: string) {
    return (await this.parts(key, ref)).map((p) => p.PartNumber!);
  }
  async completeUpload(key: string, ref: string) {
    const Bucket = this.bucket('uploads');
    const parts = await this.parts(key, ref);
    await this.client.send(
      new CompleteMultipartUploadCommand({
        Bucket,
        Key: key,
        UploadId: ref,
        MultipartUpload: { Parts: parts.map((p) => ({ PartNumber: p.PartNumber, ETag: p.ETag })) },
      }),
    );
    const head = await this.client.send(new HeadObjectCommand({ Bucket, Key: key }));
    return head.ContentLength ?? 0;
  }
  async signSmallPut(key: string) {
    return getSignedUrl(this.client, new PutObjectCommand({ Bucket: this.bucket('uploads'), Key: key }), {
      expiresIn: 600,
    });
  }
  async readSmall(bucket: Bucket, key: string, maxBytes: number) {
    const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket(bucket), Key: key }));
    if ((r.ContentLength ?? Infinity) > maxBytes) throw new Error('File is too large');
    return Buffer.from(await r.Body!.transformToByteArray());
  }
  async download(bucket: Bucket, key: string, file: string) {
    const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket(bucket), Key: key }));
    await pipeline(r.Body as Readable, createWriteStream(file));
  }
  async putFile(bucket: Bucket, key: string, file: string, contentType: string) {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket(bucket),
        Key: key,
        Body: createReadStream(file),
        ContentLength: (await stat(file)).size,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );
  }
  async putBuffer(bucket: Bucket, key: string, body: Buffer, contentType: string) {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket(bucket),
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );
  }
  async deletePrefix(bucket: Bucket, prefix: string) {
    if (prefix.split('/').filter(Boolean).length < 2) throw new Error('Refusing to delete a broad prefix');
    const Bucket = this.bucket(bucket);
    for (;;) {
      const page = await this.client.send(new ListObjectsV2Command({ Bucket, Prefix: prefix }));
      if (!page.Contents?.length) return;
      await this.client.send(
        new DeleteObjectsCommand({
          Bucket,
          Delete: { Objects: page.Contents.map((o) => ({ Key: o.Key! })) },
        }),
      );
      if (!page.IsTruncated) return;
    }
  }

  publicUrl(key: string) {
    return `https://${this.config.CLOUDFRONT_DOMAIN}/${key}`;
  }

  grantPlayback(prefix: string, ttlSeconds: number) {
    const domain = this.config.CLOUDFRONT_DOMAIN!;
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    const policy = JSON.stringify({
      Statement: [
        {
          Resource: `https://${domain}/${prefix}/*`,
          Condition: { DateLessThan: { 'AWS:EpochTime': Math.floor(expiresAt.getTime() / 1000) } },
        },
      ],
    });
    const cookies = getSignedCookies({
      policy,
      keyPairId: this.config.CLOUDFRONT_KEY_PAIR_ID!,
      privateKey: this.config.CLOUDFRONT_PRIVATE_KEY!.replace(/\\n/g, '\n'),
    });
    // The CDN host is a sibling of the web host (media.example.com), so share the parent domain.
    const parent = domain.split('.').slice(1).join('.');
    return {
      manifestUrl: `https://${domain}/${prefix}/master.m3u8`,
      cookies: Object.entries(cookies).map(([name, value]) => ({
        name,
        value: String(value),
        path: `/${prefix}/`,
        domain: parent,
      })),
      expiresAt,
    };
  }
}
