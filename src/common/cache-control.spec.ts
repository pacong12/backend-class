import { Controller, Get } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { of } from 'rxjs';
import { CatalogController } from '../catalog/catalog.controller.js';
import { CacheControl, CacheControlInterceptor, NO_STORE, noStoreByDefault, PUBLIC_SHORT } from './cache-control.js';

@Controller()
class Sample {
  @Get() plain() {}
  @CacheControl('public, max-age=5') @Get('x') cached() {}
}

/** Handler diambil lewat namanya (dekorator menyimpan metadata pada fungsi method itu). */
function run(cls: { prototype: object }, method: string) {
  const handler = Object.getOwnPropertyDescriptor(cls.prototype, method)?.value as () => unknown;
  const res = { headers: {} as Record<string, string>, setHeader(k: string, v: string) { this.headers[k] = v; } };
  noStoreByDefault({}, res as any, () => undefined);
  const ctx = { getType: () => 'http', getHandler: () => handler, getClass: () => cls, switchToHttp: () => ({ getResponse: () => res }) };
  new CacheControlInterceptor(new Reflector()).intercept(ctx as any, { handle: () => of(null) });
  return res.headers['Cache-Control'];
}

describe('Cache-Control', () => {
  it('bawaan: private, no-store (data pribadi/berbayar tidak pernah disimpan proxy/CDN)', () => {
    expect(NO_STORE).toBe('private, no-store');
    expect(run(Sample, 'plain')).toBe(NO_STORE);
  });

  it('@CacheControl menimpa bawaan untuk endpoint itu saja', () => {
    expect(run(Sample, 'cached')).toBe('public, max-age=5');
  });

  it('katalog publik boleh di-cache singkat', () => {
    expect(run(CatalogController, 'list')).toBe(PUBLIC_SHORT);
    expect(PUBLIC_SHORT).toMatch(/^public, max-age=60/);
  });

  it('middleware memasang bawaan sebelum guard (respons 401/429/415 juga tercakup)', () => {
    const res = { setHeader: vi.fn() };
    const next = vi.fn();
    noStoreByDefault({}, res as any, next);
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', NO_STORE);
    expect(next).toHaveBeenCalledOnce();
  });
});
