import { ConsoleLogger, type LogLevel } from '@nestjs/common';
import { requestContext } from './request-context.js';

/**
 * Logger aplikasi: setiap baris log yang ditulis selama sebuah request membawa requestId (dan userId bila
 * sudah login), jadi satu laporan bisa ditelusuri dari awal sampai akhir.
 * Produksi (atau LOG_FORMAT=json): satu objek JSON per baris, siap untuk layanan log.
 */
export class AppLogger extends ConsoleLogger {
  protected getJsonLogObject(message: unknown, options: Parameters<ConsoleLogger['getJsonLogObject']>[1]) {
    const obj = super.getJsonLogObject(message, options);
    const store = requestContext.getStore();
    if (store) {
      obj.requestId = store.requestId;
      if (store.userId) obj.userId = store.userId;
    }
    return obj;
  }

  protected formatMessage(
    logLevel: LogLevel, message: unknown, pidMessage: string, formattedLogLevel: string,
    contextMessage: string, timestampDiff: string, params?: Record<string, unknown>,
  ) {
    const store = requestContext.getStore();
    const tag = store ? `[${store.requestId}${store.userId ? ` u:${store.userId}` : ''}] ` : '';
    return super.formatMessage(logLevel, message, pidMessage, formattedLogLevel, contextMessage + tag, timestampDiff, params);
  }
}

export const jsonLogs = (env = process.env) => env.NODE_ENV === 'production' || env.LOG_FORMAT === 'json';
