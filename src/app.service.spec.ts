import { ServiceUnavailableException } from '@nestjs/common';
import { AppService } from './app.service.js';

describe('AppService.health', () => {
  it('200 {status: ok} bila database terjangkau', async () => {
    await expect(new AppService({ $queryRaw: vi.fn().mockResolvedValue([1]) } as any).health()).resolves.toEqual({ status: 'ok' });
  });

  it('503 bila database tidak terjangkau', async () => {
    const svc = new AppService({ $queryRaw: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')) } as any);
    await expect(svc.health()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
