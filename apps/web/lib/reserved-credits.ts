export interface ReservedCreditsSettlement {
  /** Credits charged for the request once the reservation is settled. */
  creditsDebited: number;
  /** A failed refund or extra debit. The reservation stands as the charge. */
  failure?: {
    amount: number;
    error: unknown;
    operation: 'debit' | 'refund';
  };
  /** Extra cost the user's balance could not cover. */
  uncollectedCredits: number;
}

/**
 * Settle an upfront credit reservation against the generation's actual cost.
 * Refunds any excess, or collects the extra cost up to the remaining balance:
 * the provider work already happened, so the balance never goes negative.
 * Callers pass their own credit queries (session or admin client) and log the
 * result.
 */
export async function settleReservedCredits({
  actualCredits,
  debitUpTo,
  refund,
  reservedCredits,
}: {
  actualCredits: number;
  debitUpTo: (amount: number) => Promise<number>;
  refund: (amount: number) => Promise<void>;
  reservedCredits: number;
}): Promise<ReservedCreditsSettlement> {
  if (actualCredits === reservedCredits) {
    return { creditsDebited: reservedCredits, uncollectedCredits: 0 };
  }

  if (actualCredits < reservedCredits) {
    const amount = reservedCredits - actualCredits;
    try {
      await refund(amount);
      return { creditsDebited: actualCredits, uncollectedCredits: 0 };
    } catch (error) {
      return {
        creditsDebited: reservedCredits,
        failure: { amount, error, operation: 'refund' },
        uncollectedCredits: 0,
      };
    }
  }

  const amount = actualCredits - reservedCredits;
  try {
    const collected = await debitUpTo(amount);
    return {
      creditsDebited: reservedCredits + collected,
      uncollectedCredits: amount - collected,
    };
  } catch (error) {
    return {
      creditsDebited: reservedCredits,
      failure: { amount, error, operation: 'debit' },
      uncollectedCredits: amount,
    };
  }
}
