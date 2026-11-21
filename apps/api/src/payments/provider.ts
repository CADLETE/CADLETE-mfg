import { createHmac } from 'node:crypto';
import { safeEqual } from '../auth/tokens';

export type ProviderPayment = {
  id: string;
  orderId: string;
  status: 'captured' | 'authorized' | 'failed' | 'refunded' | 'other';
  amountMinor: number;
  currency: string;
  method: string | null;
};

/** Payment gateway abstraction. Razorpay is the first implementation; an
 * international provider can be added behind the same interface. */
export interface PaymentProvider {
  readonly name: string;
  readonly publicKey: string;
  createOrder(input: {
    amountMinor: number;
    currency: string;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<{ providerOrderId: string }>;
  verifyCheckoutSignature(input: { providerOrderId: string; providerPaymentId: string; signature: string }): boolean;
  fetchPayment(providerPaymentId: string): Promise<ProviderPayment>;
  verifyWebhook(rawBody: Buffer, signature: string | undefined): boolean;
}

/** Currencies with two decimal minor units (the ones CADLETE quotes in). */
export const toMinor = (amount: string | number) => Math.round(Number(amount) * 100);

const hmac = (secret: string, data: string | Buffer) => createHmac('sha256', secret).update(data).digest('hex');

export class RazorpayProvider implements PaymentProvider {
  readonly name = 'razorpay';
  constructor(
    readonly publicKey: string,
    private readonly secret: string,
    private readonly webhookSecret: string | undefined,
    private readonly base = 'https://api.razorpay.com/v1',
  ) {}

  private async call(path: string, init: RequestInit = {}) {
    const res = await fetch(`${this.base}${path}`, {
      ...init,
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.publicKey}:${this.secret}`).toString('base64')}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) throw new Error(`Razorpay ${path} failed: ${res.status} ${body?.error?.description ?? ''}`);
    return body;
  }

  async createOrder(input: { amountMinor: number; currency: string; receipt: string; notes: Record<string, string> }) {
    const o = await this.call('/orders', {
      method: 'POST',
      body: JSON.stringify({ amount: input.amountMinor, currency: input.currency, receipt: input.receipt, notes: input.notes }),
    });
    return { providerOrderId: String(o.id) };
  }

  verifyCheckoutSignature(input: { providerOrderId: string; providerPaymentId: string; signature: string }) {
    return safeEqual(hmac(this.secret, `${input.providerOrderId}|${input.providerPaymentId}`), input.signature);
  }

  async fetchPayment(id: string): Promise<ProviderPayment> {
    const p = await this.call(`/payments/${encodeURIComponent(id)}`);
    const status =
      p.status === 'captured'
        ? 'captured'
        : p.status === 'authorized'
          ? 'authorized'
          : p.status === 'failed'
            ? 'failed'
            : p.status === 'refunded'
              ? 'refunded'
              : 'other';
    return {
      id: String(p.id),
      orderId: String(p.order_id),
      status,
      amountMinor: Number(p.amount),
      currency: String(p.currency),
      method: p.method ?? null,
    };
  }

  verifyWebhook(rawBody: Buffer, signature: string | undefined) {
    if (!this.webhookSecret || !signature) return false;
    return safeEqual(hmac(this.webhookSecret, rawBody), signature);
  }
}

export function razorpaySignature(secret: string, data: string | Buffer) {
  return hmac(secret, data);
}
