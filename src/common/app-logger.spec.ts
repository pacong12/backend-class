import { AppLogger, jsonLogs } from './app-logger.js';
import { requestContext } from './request-context.js';

function capture(json: boolean) {
  const out: string[] = [];
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: any) => (out.push(String(chunk)), true));
  const logger = new AppLogger({ json, colors: false });
  return { logger, out, restore: () => spy.mockRestore() };
}

describe('AppLogger', () => {
  it('JSON: requestId & userId ikut di setiap baris selama request', () => {
    const { logger, out, restore } = capture(true);
    requestContext.run({ requestId: 'req-1', userId: 'u1' }, () => logger.log('pembayaran diterima', 'OrdersService'));
    logger.log('di luar request', 'Main');
    restore();
    const [inReq, outside] = out.map((l) => JSON.parse(l));
    expect(inReq).toMatchObject({ level: 'log', message: 'pembayaran diterima', context: 'OrdersService', requestId: 'req-1', userId: 'u1' });
    expect(outside).not.toHaveProperty('requestId');
  });

  it('teks (development): tag [requestId u:userId] sebelum pesan', () => {
    const { logger, out, restore } = capture(false);
    requestContext.run({ requestId: 'req-2' }, () => logger.log('halo', 'HTTP'));
    restore();
    expect(out[0]).toMatch(/\[HTTP\] \[req-2\] halo/);
  });

  it('format JSON aktif di produksi atau bila LOG_FORMAT=json', () => {
    expect(jsonLogs({ NODE_ENV: 'production' })).toBe(true);
    expect(jsonLogs({ LOG_FORMAT: 'json' })).toBe(true);
    expect(jsonLogs({ NODE_ENV: 'development' })).toBe(false);
  });
});
