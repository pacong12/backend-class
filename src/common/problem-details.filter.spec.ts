import { BadRequestException, ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ProblemDetailsFilter, statusTitle } from './problem-details.filter.js';
import { requestContext } from './request-context.js';
import { TooManyAttemptsException } from './too-many-attempts.exception.js';
import { requireJson } from './require-json.middleware.js';

function response() {
  const res: any = { headers: {} as Record<string, string> };
  res.status = vi.fn((s: number) => ((res.statusCode = s), res));
  res.type = vi.fn((t: string) => ((res.contentType = t), res));
  res.send = vi.fn((b: string) => ((res.body = JSON.parse(b)), res));
  res.setHeader = vi.fn((k: string, v: string) => (res.headers[k] = v));
  return res;
}

/** Router Express tiruan: GET & POST /api/catalog terdaftar */
const routes = [{ route: { methods: { get: true, post: true } }, match: (p: string) => p === '/api/catalog' }];

function run(exception: unknown, req: Record<string, unknown> = {}) {
  const res = response();
  const filter = new ProblemDetailsFilter({ httpAdapter: { getInstance: () => ({ router: { stack: routes } }) } } as any);
  const request = { method: 'GET', path: '/api/x', originalUrl: '/api/x?a=1', headers: {}, route: {}, ...req };
  filter.catch(exception, { switchToHttp: () => ({ getRequest: () => request, getResponse: () => res }) } as any);
  return res;
}

describe('ProblemDetailsFilter (RFC 9457)', () => {
  it('format application/problem+json dengan type, title, status, detail, instance', () => {
    const res = run(new NotFoundException('Kelas tidak ditemukan.'));
    expect(res.statusCode).toBe(404);
    expect(res.contentType).toBe('application/problem+json');
    expect(res.body).toEqual({ type: 'about:blank', title: 'Not Found', status: 404, detail: 'Kelas tidak ditemukan.', instance: '/api/x' });
  });

  it('error tidak pernah di-cache, walau endpoint-nya publik', () => {
    const res = run(new NotFoundException('Kelas tidak ditemukan.'));
    expect(res.headers['Cache-Control']).toBe('private, no-store');
  });

  it('429 percobaan login: header Retry-After (RFC 9110 §10.2.3)', () => {
    const res = run(new TooManyAttemptsException(840));
    expect(res.statusCode).toBe(429);
    expect(res.headers['Retry-After']).toBe('840');
    expect(res.body.title).toBe('Too Many Requests');
  });

  it('requestId ikut di body error supaya bisa dilaporkan pembeli', () => {
    const res = requestContext.run({ requestId: 'req-xyz' }, () => run(new NotFoundException('x')));
    expect(res.body.requestId).toBe('req-xyz');
  });

  it('pesan validasi masuk ke ekstensi errors', () => {
    const res = run(new BadRequestException(['slug tidak valid', 'title wajib diisi']));
    expect(res.body).toMatchObject({ status: 400, title: 'Bad Request', detail: 'Data yang dikirim tidak valid.', errors: ['slug tidak valid', 'title wajib diisi'] });
  });

  it('401 tanpa token: WWW-Authenticate Bearer (RFC 9110 §15.5.2)', () => {
    expect(run(new UnauthorizedException()).headers['WWW-Authenticate']).toBe('Bearer realm="api"');
  });

  it('401 dengan token tidak valid: error="invalid_token" (RFC 6750 §3)', () => {
    const res = run(new UnauthorizedException(), { headers: { authorization: 'Bearer abc' } });
    expect(res.headers['WWW-Authenticate']).toBe('Bearer realm="api", error="invalid_token"');
  });

  it('403 tidak mendapat WWW-Authenticate', () => {
    expect(run(new ForbiddenException()).headers).not.toHaveProperty('WWW-Authenticate');
  });

  it('rute ada untuk metode lain → 405 + Allow (RFC 9110 §15.5.6)', () => {
    const notFoundRoute = { path: '*path', methods: { _all: true } }; // handler 404 bawaan Nest
    const res = run(new NotFoundException(), { method: 'DELETE', path: '/catalog', originalUrl: '/api/catalog?x=1', route: notFoundRoute });
    expect(res.statusCode).toBe(405);
    expect(res.headers.Allow).toBe('GET, HEAD, OPTIONS, POST');
    expect(res.body.title).toBe('Method Not Allowed');
  });

  it('rute benar-benar tidak ada → 404', () => {
    const res = run(new NotFoundException(), { method: 'GET', path: '/tidak-ada', originalUrl: '/api/tidak-ada', route: { path: '*path', methods: { _all: true } } });
    expect(res.statusCode).toBe(404);
    expect(res.body.detail).toBe('Rute GET /api/tidak-ada tidak ditemukan.');
  });

  it('404 dari handler (data tidak ada) tidak diubah menjadi 405', () => {
    const res = run(new NotFoundException('Kelas tidak ditemukan.'), { method: 'GET', originalUrl: '/api/catalog', route: { path: '/api/catalog', methods: { get: true } } });
    expect(res.statusCode).toBe(404);
  });

  it('error tak terduga → 500 tanpa membocorkan pesan internal', () => {
    const res = run(new Error('password=rahasia koneksi DB gagal'));
    expect(res.statusCode).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('rahasia');
    expect(res.body.detail).toBe('Terjadi kesalahan di server.');
  });

  it('judul memakai nama RFC 9110', () => {
    expect(statusTitle(413)).toBe('Content Too Large');
    expect(statusTitle(422)).toBe('Unprocessable Content');
    expect(statusTitle(415)).toBe('Unsupported Media Type');
  });
});

describe('requireJson (415)', () => {
  const call = (method: string, headers: Record<string, string>) => {
    const res = response();
    const next = vi.fn();
    requireJson({ method, headers, originalUrl: '/api/auth/login' } as any, res, next);
    return { res, next };
  };

  it.each([
    ['application/json', 'application/json'],
    ['application/json; charset=utf-8', 'application/json; charset=utf-8'],
    ['tipe +json', 'application/merge-patch+json'],
  ])('menerima %s', (_, ct) => {
    expect(call('POST', { 'content-type': ct, 'content-length': '10' }).next).toHaveBeenCalled();
  });

  it.each(['application/x-www-form-urlencoded', 'text/plain', 'multipart/form-data; boundary=x', ''])('menolak body "%s" dengan 415', (ct) => {
    const { res, next } = call('POST', { 'content-type': ct, 'content-length': '10' });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(415);
    expect(res.contentType).toBe('application/problem+json');
    expect(res.headers.Accept).toBe('application/json');
  });

  it('request tanpa body dan metode GET/DELETE tidak dicek', () => {
    expect(call('POST', { 'content-length': '0' }).next).toHaveBeenCalled();
    expect(call('GET', { 'content-type': 'text/plain', 'content-length': '5' }).next).toHaveBeenCalled();
    expect(call('DELETE', {}).next).toHaveBeenCalled();
  });

  it('body chunked tanpa Content-Length tetap dicek', () => {
    expect(call('PUT', { 'transfer-encoding': 'chunked', 'content-type': 'text/plain' }).res.statusCode).toBe(415);
  });
});
