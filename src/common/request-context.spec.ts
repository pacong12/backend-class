import { EventEmitter } from 'node:events';
import { currentRequestId, requestContext, requestIdMiddleware, setRequestUser } from './request-context.js';

function run(headers: Record<string, string> = {}, path = '/api/courses') {
  const res = Object.assign(new EventEmitter(), { headers: {} as Record<string, string>, statusCode: 200, setHeader(k: string, v: string) { this.headers[k] = v; } });
  let seen: string | undefined;
  requestIdMiddleware({ headers, path, originalUrl: `${path}?x=1`, method: 'GET' } as any, res as any, () => { seen = currentRequestId(); });
  return { res, seen };
}

describe('requestIdMiddleware', () => {
  it('membuat ID baru (UUID) bila tidak dikirim, dan mengirimnya di header respons', () => {
    const { res, seen } = run();
    expect(res.headers['X-Request-Id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(seen).toBe(res.headers['X-Request-Id']);
  });

  it('memakai X-Request-Id dari klien/proxy bila valid', () => {
    expect(run({ 'x-request-id': 'frontend-abc_123' }).res.headers['X-Request-Id']).toBe('frontend-abc_123');
  });

  it.each(['ada spasi', 'x'.repeat(129), '<script>', ''])('mengganti ID tidak valid %j', (bad) => {
    expect(run({ 'x-request-id': bad }).res.headers['X-Request-Id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('setRequestUser menambahkan userId ke konteks request yang sedang berjalan', () => {
    requestContext.run({ requestId: 'r1' }, () => {
      setRequestUser('u1');
      expect(requestContext.getStore()).toEqual({ requestId: 'r1', userId: 'u1' });
    });
  });

  it('di luar request: tidak ada ID dan setRequestUser tidak error', () => {
    expect(currentRequestId()).toBeUndefined();
    expect(() => setRequestUser('u1')).not.toThrow();
  });
});
