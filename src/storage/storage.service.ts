import { GetObjectCommand, HeadObjectCommand, NotFound, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';

export interface SignedUrl {
  url: string;
  expiresAt: Date;
}

/** Provider yang file-nya kita simpan sendiri dan bisa dibuatkan signed URL. */
export const SIGNABLE_PROVIDERS: readonly string[] = ['R2', 'S3'];
export const isSignable = (provider: string) => SIGNABLE_PROVIDERS.includes(provider);

/**
 * Cloudflare R2 (kompatibel S3). Bucket bersifat privat; semua akses lewat signed URL berumur pendek,
 * jadi tautan yang dibagikan ke orang lain berhenti berfungsi setelah kedaluwarsa.
 */
@Injectable()
export class StorageService {
  private client?: S3Client;

  constructor(private readonly config: ConfigService) {}

  private env(k: string) {
    return this.config.get<string>(k)?.trim() ?? '';
  }

  get configured() {
    return ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'].every((k) => this.env(k));
  }

  private s3() {
    if (!this.configured) throw new ServiceUnavailableException('Penyimpanan file (R2) belum dikonfigurasi.');
    this.client ??= new S3Client({
      region: 'auto',
      // R2_ENDPOINT opsional: bucket yurisdiksi EU (https://<akun>.eu.r2.cloudflarestorage.com) atau server uji S3
      endpoint: this.env('R2_ENDPOINT') || `https://${this.env('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: this.env('R2_ACCESS_KEY_ID'), secretAccessKey: this.env('R2_SECRET_ACCESS_KEY') },
      // URL gaya path (…r2.cloudflarestorage.com/<bucket>/<key>): aman untuk nama bucket bertitik
      forcePathStyle: true,
      // SDK baru menambah checksum otomatis; R2 tidak membutuhkannya, jadi hanya bila wajib
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
    return this.client;
  }

  /** URL untuk mengunduh/memutar file. `downloadAs` memaksa browser menyimpan file dengan nama itu. */
  async readUrl(key: string, expiresInSec: number, downloadAs?: string): Promise<SignedUrl> {
    const cmd = new GetObjectCommand({
      Bucket: this.env('R2_BUCKET'),
      Key: key,
      ...(downloadAs ? { ResponseContentDisposition: contentDisposition(downloadAs) } : {}),
    });
    return { url: await getSignedUrl(this.s3(), cmd, { expiresIn: expiresInSec }), expiresAt: new Date(Date.now() + expiresInSec * 1000) };
  }

  /**
   * URL untuk mengunggah satu file langsung dari browser (HTTP PUT dengan Content-Type yang sama).
   * Content-Type dan ukuran ikut ditandatangani: URL tidak bisa dipakai mengunggah jenis file lain
   * atau file yang lebih besar dari yang dideklarasikan (browser mengisi Content-Length otomatis).
   */
  async uploadUrl(key: string, contentType: string, sizeBytes: number, expiresInSec = 900): Promise<SignedUrl> {
    const cmd = new PutObjectCommand({ Bucket: this.env('R2_BUCKET'), Key: key, ContentType: contentType, ContentLength: sizeBytes });
    const url = await getSignedUrl(this.s3(), cmd, { expiresIn: expiresInSec, signableHeaders: new Set(['content-type', 'content-length']) });
    return { url, expiresAt: new Date(Date.now() + expiresInSec * 1000) };
  }

  /** Apakah file benar-benar ada di bucket (HEAD). Error selain "tidak ada" diteruskan. */
  async exists(key: string) {
    try {
      await this.s3().send(new HeadObjectCommand({ Bucket: this.env('R2_BUCKET'), Key: key }));
      return true;
    } catch (e) {
      if (e instanceof NotFound || (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return false;
      throw e;
    }
  }

  /** Key unik per file: video/2026/<uuid>/nama-file.mp4 — nama asli tetap terbaca, tidak bisa ditebak. */
  static buildKey(kind: string, filename: string) {
    return `${kind.toLowerCase()}/${new Date().getUTCFullYear()}/${randomUUID()}/${safeFilename(filename)}`;
  }
}

export function safeFilename(name: string) {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  const clean = base.normalize('NFKD').replace(/[^\w.\- ]+/g, '').trim().replace(/\s+/g, '-').replace(/^\.+/, '');
  return (clean || 'file').slice(0, 120);
}

/** Content-Disposition attachment yang aman untuk nama file non-ASCII (RFC 6266 / 5987). */
export function contentDisposition(filename: string) {
  const ascii = safeFilename(filename);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename.split(/[\\/]/).pop() ?? ascii)}`;
}
