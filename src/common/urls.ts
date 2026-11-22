import type { ConfigService } from '@nestjs/config';

/** URL frontend utama untuk tautan di email. FRONTEND_URL boleh berisi beberapa origin (dipisah koma) untuk CORS. */
export function frontendUrl(config: ConfigService) {
  return (config.get<string>('FRONTEND_URL') ?? '').split(',')[0].trim().replace(/\/$/, '');
}
