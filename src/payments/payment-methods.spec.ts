import type { ConfigService } from '@nestjs/config';
import { DOKU_PAYMENT_METHODS } from './doku-methods.js';
import { enabledPaymentMethods, PAYMENT_METHOD_CATALOG } from './payment-methods.js';

const cfg = (v?: string) => ({ get: () => v }) as unknown as ConfigService;

describe('enabledPaymentMethods', () => {
  it('bawaan: semua katalog kecuali QRIS, VA 4 bank pertama', () => {
    const codes = enabledPaymentMethods(cfg()).map((m) => m.code);
    expect(codes.slice(0, 4)).toEqual(['VIRTUAL_ACCOUNT_BCA', 'VIRTUAL_ACCOUNT_BANK_MANDIRI', 'VIRTUAL_ACCOUNT_BRI', 'VIRTUAL_ACCOUNT_BNI']);
    expect(codes).not.toContain('QRIS');
  });

  it('DOKU_PAYMENT_METHODS memilih & mengurutkan; kode di luar katalog (mis. PayLater) diabaikan', () => {
    expect(enabledPaymentMethods(cfg(' qris, VIRTUAL_ACCOUNT_BNI ,PEER_TO_PEER_KREDIVO')).map((m) => m.code)).toEqual(['QRIS', 'VIRTUAL_ACCOUNT_BNI']);
  });

  it('setiap metode katalog dikenal DOKU dan bukan PayLater', () => {
    for (const m of PAYMENT_METHOD_CATALOG) {
      expect(DOKU_PAYMENT_METHODS).toContain(m.code);
      expect(m.code.startsWith('PEER_TO_PEER')).toBe(false);
    }
  });
});
