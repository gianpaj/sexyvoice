import { afterEach, describe, expect, it, vi } from 'vitest';

import { collectPurchases } from '@/lib/collect-purchase';

vi.mock('server-only', () => ({}));

const treasury = '0x1111111111111111111111111111111111111111';
const channel = '0123456789abcdef0123456789abcdef';

function setup() {
  const invoice = {
    id: 'order-123',
    channel,
    chainId: 8453,
    token: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    decimals: 6,
    amount: '10',
    baseline: '9007199254740993',
    due: '10000000',
    treasury,
    address: '0x2222222222222222222222222222222222222222',
    expiresAt: Date.now() + 60_000,
  };
  const paid = {
    paid: true,
    status: 'paid' as const,
    received: '9007199264740993',
  };
  const createOrder = vi.fn().mockResolvedValue(invoice);
  const checkOrder = vi.fn().mockResolvedValue(paid);
  const grant = vi.fn().mockResolvedValue(true);
  const adapter = collectPurchases({ createOrder, checkOrder }, treasury);
  return { adapter, createOrder, checkOrder, grant, invoice, paid };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Base USDC one-time purchases', () => {
  it('uses server pricing and preserves the quoted promo across retries', async () => {
    vi.stubEnv('NEXT_PUBLIC_PROMO_ENABLED', 'true');
    vi.stubEnv('NEXT_PUBLIC_PROMO_BONUS_STANDARD', '500');
    const { adapter, grant, createOrder } = setup();
    const purchase = await adapter.create(adapter.quote('standard', channel));
    expect(createOrder).toHaveBeenCalledWith({ channel, amount: '10' });
    vi.stubEnv('NEXT_PUBLIC_PROMO_ENABLED', 'false');
    const seen = new Set<string>();
    grant.mockImplementation(({ invoiceId }) => {
      if (seen.has(invoiceId)) {
        return false;
      }
      seen.add(invoiceId);
      return true;
    });
    expect(await adapter.reconcile(purchase, grant)).toBe('credited');
    expect(grant).toHaveBeenCalledWith({
      channel,
      invoiceId: 'order-123',
      credits: 25_500,
    });
    expect(await adapter.reconcile(purchase, grant)).toBe('already-credited');
    expect(seen.size).toBe(1);
  });

  it('rejects invalid channels before calling the provider', async () => {
    const { adapter, createOrder } = setup();
    expect(() => adapter.quote('standard', 'public-user-id')).toThrow();
    expect(createOrder).not.toHaveBeenCalled();
  });

  it.each([
    { baseline: '-1' },
    { baseline: '1.5' },
    { chainId: 1 },
    { token: treasury },
    { decimals: 18 },
    { treasury: '0x3333333333333333333333333333333333333333' },
    { due: '1' },
    { channel: 'another-order' },
    { expiresAt: 0 },
  ])('rejects mismatched or stale invoices %o', async (fields) => {
    const { adapter, invoice } = setup();
    Object.assign(invoice, fields);
    await expect(
      adapter.create(adapter.quote('standard', channel)),
    ).rejects.toThrow();
  });

  it.each(['pending', 'expired', 'review'])(
    'does not grant on %s',
    async (status) => {
      const { adapter, checkOrder, grant } = setup();
      const purchase = await adapter.create(adapter.quote('standard', channel));
      checkOrder.mockResolvedValue({ paid: false, status, received: '0' });
      expect(await adapter.reconcile(purchase, grant)).toBe(status);
      expect(grant).not.toHaveBeenCalled();
    },
  );

  it.each([
    '-1',
    '1.5',
    ' 9007199264740993',
    '9007199264740992',
    '9007199264740994',
  ])('holds an inexact total of %s for review', async (received) => {
    const { adapter, paid, grant } = setup();
    const purchase = await adapter.create(adapter.quote('standard', channel));
    paid.received = received;
    expect(await adapter.reconcile(purchase, grant)).toBe('review');
    expect(grant).not.toHaveBeenCalled();
  });

  it('reuses the stored quote after a lost create response', async () => {
    vi.stubEnv('NEXT_PUBLIC_PROMO_ENABLED', 'true');
    vi.stubEnv('NEXT_PUBLIC_PROMO_BONUS_STANDARD', '500');
    const { adapter, createOrder } = setup();
    const saved = adapter.quote('standard', channel);
    createOrder.mockRejectedValueOnce(new Error('timeout'));
    await expect(adapter.create(saved)).rejects.toThrow('timeout');
    vi.stubEnv('NEXT_PUBLIC_PROMO_ENABLED', 'false');
    expect((await adapter.create(saved)).credits).toBe(25_500);
  });

  it('honors the provider verdict when a check finishes across the expiry boundary', async () => {
    const { adapter, grant, invoice, checkOrder, paid } = setup();
    const purchase = await adapter.create(adapter.quote('standard', channel));
    vi.useFakeTimers();
    try {
      checkOrder.mockImplementationOnce(async () => {
        vi.setSystemTime(invoice.expiresAt + 1);
        return paid;
      });
      expect(await adapter.reconcile(purchase, grant)).toBe('credited');
    } finally {
      vi.useRealTimers();
    }
  });

  it('propagates provider failure without crediting', async () => {
    const { adapter, checkOrder, grant } = setup();
    const purchase = await adapter.create(adapter.quote('standard', channel));
    checkOrder.mockRejectedValue(new Error('timeout'));
    await expect(adapter.reconcile(purchase, grant)).rejects.toThrow('timeout');
    expect(grant).not.toHaveBeenCalled();
  });
});
