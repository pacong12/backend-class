import { PaymentsJobs } from './payments.jobs.js';

describe('PaymentsJobs', () => {
  it('menjalankan penutupan order kedaluwarsa', async () => {
    const orders = { expireStaleOrders: vi.fn().mockResolvedValue(3) };
    await new PaymentsJobs(orders as any).expireStaleOrders();
    expect(orders.expireStaleOrders).toHaveBeenCalledOnce();
  });

  it('tidak berjalan ganda bila putaran sebelumnya belum selesai', async () => {
    let release!: () => void;
    const orders = { expireStaleOrders: vi.fn(() => new Promise<number>((r) => (release = () => r(0)))) };
    const job = new PaymentsJobs(orders as any);
    const first = job.expireStaleOrders();
    await job.expireStaleOrders();
    release();
    await first;
    expect(orders.expireStaleOrders).toHaveBeenCalledOnce();
  });

  it('error tidak menghentikan aplikasi dan putaran berikutnya tetap jalan', async () => {
    const orders = { expireStaleOrders: vi.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValueOnce(0) };
    const job = new PaymentsJobs(orders as any);
    await expect(job.expireStaleOrders()).resolves.toBeUndefined();
    await job.expireStaleOrders();
    expect(orders.expireStaleOrders).toHaveBeenCalledTimes(2);
  });
});
