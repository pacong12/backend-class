import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../common/decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isSignable, StorageService } from '../storage/storage.service.js';
import { AdminWriter } from './admin-writer.service.js';
import type * as D from './admin.dto.js';
import { youtubeId } from './youtube.js';

/** Media (video, gambar, file) dan upload langsung ke R2. */
@Injectable()
export class AdminMediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly writer: AdminWriter,
    private readonly storage: StorageService,
  ) {}

  list() {
    return this.prisma.mediaAsset.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
  }

  /** Daftarkan media yang sudah ada di penyedia lain (mis. id video Bunny/Vimeo). */
  async create(actor: AuthUser, dto: D.CreateMediaDto) {
    const data = dto.provider === 'YOUTUBE' ? { ...dto, ref: this.youtubeRef(dto) } : dto;
    return this.writer.save(actor, 'media.create', 'MediaAsset', () => this.prisma.mediaAsset.create({ data }));
  }

  /** YouTube: hanya untuk video; link apa pun disimpan sebagai id video. Durasi diisi admin (tidak bisa dibaca tanpa API key). */
  private youtubeRef(dto: D.CreateMediaDto) {
    if (dto.kind !== 'VIDEO') throw new BadRequestException('Provider YOUTUBE hanya untuk media VIDEO.');
    const id = youtubeId(dto.ref);
    if (!id) throw new BadRequestException('ref YOUTUBE harus id video (11 karakter) atau link YouTube.');
    return id;
  }

  /**
   * Langkah 1 upload: membuat data media + URL upload R2 (berlaku 15 menit).
   * Langkah 2: browser mengirim file dengan HTTP PUT ke `upload.url` dan header Content-Type yang sama;
   * ukuran file harus persis `sizeBytes`.
   * File tidak melewati server ini, jadi video besar tidak membebani API.
   */
  async requestUpload(actor: AuthUser, dto: D.RequestUploadDto) {
    const mime = dto.mimeType.toLowerCase();
    if (dto.kind === 'VIDEO' && !mime.startsWith('video/')) throw new BadRequestException('Media VIDEO harus bertipe video/*.');
    if (dto.kind === 'IMAGE' && !mime.startsWith('image/')) throw new BadRequestException('Media IMAGE harus bertipe image/*.');
    const key = StorageService.buildKey(dto.kind, dto.filename);
    const upload = await this.storage.uploadUrl(key, mime, dto.sizeBytes);
    const asset = await this.writer.save(actor, 'media.upload', 'MediaAsset', () =>
      this.prisma.mediaAsset.create({
        data: { kind: dto.kind, provider: 'R2', ref: key, filename: dto.filename, mimeType: mime, sizeBytes: dto.sizeBytes, durationSec: dto.durationSec },
      }), { key, sizeBytes: dto.sizeBytes });
    return { asset, upload: { method: 'PUT', url: upload.url, headers: { 'Content-Type': mime }, expiresAt: upload.expiresAt } };
  }

  /** Pratinjau untuk admin: R2 → signed URL 1 jam; provider lain → id embed. */
  async previewUrl(id: string) {
    const row = await this.prisma.mediaAsset.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Media tidak ditemukan.');
    if (!isSignable(row.provider)) return { provider: row.provider, ref: row.ref };
    return { provider: row.provider, ...(await this.storage.readUrl(row.ref, 3600)) };
  }

  /** Media yang masih dipakai unduhan tidak bisa dihapus (409). */
  remove(actor: AuthUser, id: string) {
    return this.writer.run(actor, 'media.delete', 'MediaAsset', id, () => this.prisma.mediaAsset.delete({ where: { id } }));
  }
}
