import { afterEach, describe, expect, it, vi } from 'vitest';

import { collectTopups } from '@/lib/collect-topup';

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
  const adapter = collectTopups({ createOrder, checkOrder }, treasury);
  return { adapter, createOrder, checkOrder, grant, invoice, paid };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Base USDC top-ups', () => {
  it('uses server pricing and preserves the quoted promo across retries', async () => {
    vi.stubEnv('NEXT_PUBLIC_PROMO_ENABLED', 'true');
    vi.stubEnv('NEXT_PUBLIC_PROMO_BONUS_STANDARD', '500');
    const { adapter, grant, createOrder } = setup();
    const purchase = await adapter.create('standard', channel);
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
    await expect(
      adapter.create('standard', 'public-user-id'),
    ).rejects.toThrow();
    expect(createOrder).not.toHaveBeenCalled();
  });

  it.each([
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
    await expect(adapter.create('standard', channel)).rejects.toThrow();
  });

  it.each(['pending', 'expired', 'review'])(
    'does not grant on %s',
    async (status) => {
      const { adapter, checkOrder, grant } = setup();
      const purchase = await adapter.create('standard', channel);
      checkOrder.mockResolvedValue({ paid: false, status, received: '0' });
      expect(await adapter.reconcile(purchase, grant)).toBe(status);
      expect(grant).not.toHaveBeenCalled();
    },
  );

  it.each(['9007199264740992', '9007199264740994'])(
    'holds an inexact total of %s for review',
    async (received) => {
      const { adapter, paid, grant } = setup();
      const purchase = await adapter.create('standard', channel);
      paid.received = received;
      expect(await adapter.reconcile(purchase, grant)).toBe('review');
      expect(grant).not.toHaveBeenCalled();
    },
  );

  it('propagates provider failure without crediting', async () => {
    const { adapter, checkOrder, grant } = setup();
    const purchase = await adapter.create('standard', channel);
    checkOrder.mockRejectedValue(new Error('timeout'));
    await expect(adapter.reconcile(purchase, grant)).rejects.toThrow('timeout');
    expect(grant).not.toHaveBeenCalled();
  });
});
