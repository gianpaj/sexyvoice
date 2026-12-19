import 'server-only';

import { getTopupPackages, type PackageType } from './stripe/pricing';

const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';

interface Invoice {
  address: string;
  amount: string;
  baseline: string;
  chainId: number;
  channel: string;
  decimals: number;
  due: string;
  expiresAt: number;
  id: string;
  token: string;
  treasury: string;
}

interface Collect<T extends Invoice> {
  checkOrder: (invoice: T) => Promise<{
    paid: boolean;
    status: 'paid' | 'review' | 'expired' | 'pending';
    received: string;
  }>;
  createOrder: (request: { channel: string; amount: string }) => Promise<T>;
}

interface Purchase<T extends Invoice> {
  amount: string;
  channel: string;
  credits: number;
  invoice: T;
  packageId: Exclude<PackageType, 'free'>;
}

function validAddress(address: string) {
  return /^0x[0-9a-f]{40}$/i.test(address) && !/^0x0{40}$/i.test(address);
}

export function collectTopups<T extends Invoice>(
  client: Collect<T>,
  treasury: string,
) {
  if (!validAddress(treasury)) {
    throw new Error('Invalid treasury');
  }

  function validate({ invoice, amount, channel, credits }: Purchase<T>) {
    if (
      invoice.chainId !== 8453 ||
      invoice.token.toLowerCase() !== BASE_USDC ||
      invoice.decimals !== 6 ||
      invoice.treasury.toLowerCase() !== treasury.toLowerCase() ||
      !validAddress(invoice.address) ||
      invoice.address.toLowerCase() === treasury.toLowerCase() ||
      invoice.channel !== channel ||
      invoice.amount !== amount ||
      !/^[1-9]\d*$/.test(amount) ||
      invoice.due !== String(BigInt(amount) * BigInt(1_000_000)) ||
      !Number.isSafeInteger(credits) ||
      credits <= 0 ||
      !Number.isSafeInteger(invoice.expiresAt)
    ) {
      throw new Error('Invalid Base USDC top-up');
    }
  }

  async function create(packageId: Purchase<T>['packageId'], channel: string) {
    if (
      !(
        ['starter', 'standard', 'pro'].includes(packageId) &&
        /^[a-f0-9]{32}$/.test(channel)
      )
    ) {
      throw new Error('Invalid top-up request');
    }
    const { dollarAmount, credits } = getTopupPackages('en')[packageId];
    if (
      !Number.isSafeInteger(dollarAmount) ||
      dollarAmount <= 0 ||
      !Number.isSafeInteger(credits) ||
      credits <= 0
    ) {
      throw new Error('Invalid package');
    }
    const amount = String(dollarAmount);
    const invoice = await client.createOrder({ channel, amount });
    const purchase = { invoice, channel, amount, credits, packageId };
    validate(purchase);
    if (invoice.expiresAt <= Date.now()) {
      throw new Error('Expired invoice');
    }
    return purchase;
  }

  async function reconcile(
    purchase: Purchase<T>,
    grantOnce: (grant: {
      channel: string;
      invoiceId: string;
      credits: number;
    }) => Promise<boolean>,
  ) {
    validate(purchase);
    const { invoice, channel, credits } = purchase;
    const result = await client.checkOrder(invoice);
    if (result.status !== 'paid') {
      return result.paid ? 'review' : result.status;
    }
    if (
      !result.paid ||
      Date.now() >= invoice.expiresAt ||
      BigInt(result.received) !== BigInt(invoice.baseline) + BigInt(invoice.due)
    ) {
      return 'review';
    }
    const granted = await grantOnce({
      channel,
      invoiceId: invoice.id,
      credits,
    });
    return granted ? 'credited' : 'already-credited';
  }

  return { create, reconcile };
}
