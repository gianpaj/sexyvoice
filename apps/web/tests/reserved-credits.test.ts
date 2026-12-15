import { describe, expect, it, vi } from 'vitest';

import { settleReservedCredits } from '@/lib/reserved-credits';

function settle({
  actualCredits,
  balance = Number.POSITIVE_INFINITY,
  debitError,
  refundError,
}: {
  actualCredits: number;
  balance?: number;
  debitError?: Error;
  refundError?: Error;
}) {
  const debitUpTo = vi.fn((amount: number) =>
    debitError
      ? Promise.reject(debitError)
      : Promise.resolve(Math.min(amount, balance)),
  );
  const refund = vi.fn(() =>
    refundError ? Promise.reject(refundError) : Promise.resolve(),
  );
  const result = settleReservedCredits({
    actualCredits,
    debitUpTo,
    refund,
    reservedCredits: 100,
  });
  return { debitUpTo, refund, result };
}

describe('settleReservedCredits', () => {
  it('keeps the reservation when it matches the cost', async () => {
    const { debitUpTo, refund, result } = settle({ actualCredits: 100 });

    expect(await result).toEqual({
      creditsDebited: 100,
      uncollectedCredits: 0,
    });
    expect(debitUpTo).not.toHaveBeenCalled();
    expect(refund).not.toHaveBeenCalled();
  });

  it('refunds the unused part of the reservation', async () => {
    const { refund, result } = settle({ actualCredits: 60 });

    expect(await result).toEqual({ creditsDebited: 60, uncollectedCredits: 0 });
    expect(refund).toHaveBeenCalledWith(40);
  });

  it('collects the extra cost when the balance covers it', async () => {
    const { debitUpTo, result } = settle({ actualCredits: 150 });

    expect(await result).toEqual({
      creditsDebited: 150,
      uncollectedCredits: 0,
    });
    expect(debitUpTo).toHaveBeenCalledWith(50);
  });

  it('reports the extra cost the balance could not cover', async () => {
    const { result } = settle({ actualCredits: 150, balance: 20 });

    expect(await result).toEqual({
      creditsDebited: 120,
      uncollectedCredits: 30,
    });
  });

  it('charges the reservation when the refund fails', async () => {
    const error = new Error('refund failed');
    const { result } = settle({ actualCredits: 60, refundError: error });

    expect(await result).toEqual({
      creditsDebited: 100,
      failure: { amount: 40, error, operation: 'refund' },
      uncollectedCredits: 0,
    });
  });

  it('charges the reservation when the extra debit fails', async () => {
    const error = new Error('debit failed');
    const { result } = settle({ actualCredits: 150, debitError: error });

    expect(await result).toEqual({
      creditsDebited: 100,
      failure: { amount: 50, error, operation: 'debit' },
      uncollectedCredits: 50,
    });
  });
});
