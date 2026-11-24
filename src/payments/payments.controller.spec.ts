import { UnauthorizedException } from '@nestjs/common';
import { PaymentsController } from './payments.controller.js';

describe('PaymentsController.notify', () => {
  const req = (body: string) => ({ rawBody: Buffer.from(body), headers: { 'client-id': 'c', 'request-id': 'r1', 'request-timestamp': 't', signature: 's' } }) as any;

  function setup(valid: boolean) {
    const orders = { handleNotification: vi.fn().mockResolvedValue({ fulfilled: true }) };
    const doku = { verifyNotification: vi.fn().mockReturnValue(valid) };
    return { ctrl: new PaymentsController(orders as any, {} as any, {} as any, doku as any), orders };
  }

  it('signature valid → 200 dengan hasil proses', async () => {
    const { ctrl, orders } = setup(true);
    await expect(ctrl.notify(req('{"order":{}}'))).resolves.toEqual({ fulfilled: true });
    expect(orders.handleNotification).toHaveBeenCalledWith('r1', { order: {} }, true);
  });

  it('signature salah → tetap dicatat, lalu 401 supaya DOKU mengulang', async () => {
    const { ctrl, orders } = setup(false);
    await expect(ctrl.notify(req('{"order":{}}'))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(orders.handleNotification).toHaveBeenCalledWith('invalid:r1', { order: {} }, false);
  });

  it('body bukan JSON tetap dicatat (sebagai teks), tidak crash', async () => {
    const { ctrl, orders } = setup(false);
    await expect(ctrl.notify(req('bukan json'))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(orders.handleNotification.mock.calls[0][1]).toEqual({ unparsable: 'bukan json' });
  });
});
