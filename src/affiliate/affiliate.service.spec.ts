import { NotFoundException } from '@nestjs/common';
import { AffiliateService } from './affiliate.service.js';

function setup(coupon: any) {
  const prisma = { coupon: { findUnique: vi.fn().mockResolvedValue(coupon) } };
  return { svc: new AffiliateService(prisma as any, {} as any), prisma };
}
const base = { code: 'KREATOR', type: 'PERCENT', value: 10, appliesTo: 'ANY', productId: null, affiliateName: 'Kreator', affiliateUserId: 'u1', isActive: true, validFrom: null, validUntil: null };

describe('AffiliateService.referral', () => {
  it('mengembalikan info publik tanpa id/email afiliasi, kode dinormalkan', async () => {
    const { svc, prisma } = setup(base);
    const res = await svc.referral(' kreator ');
    expect(prisma.coupon.findUnique.mock.calls[0][0].where).toEqual({ code: 'KREATOR' });
    expect(res).toEqual({ code: 'KREATOR', type: 'PERCENT', value: 10, appliesTo: 'ANY', productId: null, affiliateName: 'Kreator' });
  });

  it.each([
    ['tidak ada', null],
    ['nonaktif', { ...base, isActive: false }],
    ['bukan kupon afiliasi', { ...base, affiliateUserId: null }],
    ['belum berlaku', { ...base, validFrom: new Date(Date.now() + 86_400_000) }],
    ['sudah kedaluwarsa', { ...base, validUntil: new Date(Date.now() - 86_400_000) }],
  ])('404 bila %s', async (_n, c) => {
    await expect(setup(c).svc.referral('KREATOR')).rejects.toBeInstanceOf(NotFoundException);
  });
});
