import { randomUUID } from 'node:crypto';
import type { AppConfig } from '@kreator/config';
import { hmac, safeEqual } from '../common/crypto.js';

export type EventType =
  | 'charge.succeeded'
  | 'charge.failed'
  | 'mandate.revoked'
  | 'refund.processed'
  | 'refund.failed'
  | 'dispute.opened'
  | 'dispute.won'
  | 'dispute.lost'
  | 'ignored';

/** One provider event in our own words. Only these fields are stored: no card or contact data. */
export interface PaymentEvent {
  eventId: string;
  type: EventType;
  mandateRef?: string;
  providerPaymentId?: string;
  amountPaise?: number;
  currency?: string;
  feePaise?: number;
  feeTaxPaise?: number;
  periodStart?: string;
  periodEnd?: string;
  refundId?: string;
  providerRefundId?: string;
  disputeId?: string;
}
export interface CheckoutRequest {
  paymentId: string;
  membershipId: string;
  planId: string;
  planName: string;
  providerPlanRef: string | null;
  amountPaise: number;
}
export interface CheckoutResult {
  mandateRef: string;
  checkoutUrl: string;
  providerPlanRef?: string;
}
export type Headers = Record<string, string | string[] | undefined>;

export interface PaymentProvider {
  readonly name: 'mock' | 'razorpay';
  createCheckout(r: CheckoutRequest): Promise<CheckoutResult>;
  cancelMandate(mandateRef: string, atPeriodEnd: boolean): Promise<void>;
  refund(r: {
    refundId: string;
    providerPaymentId: string;
    amountPaise: number;
  }): Promise<{ providerRefundId: string }>;
  /** Check the signature over the exact bytes received. Returns null when it does not match. */
  parseWebhook(raw: Buffer, headers: Headers): PaymentEvent | null;
}

const header = (h: Headers, name: string) => {
  const v = h[name];
  return Array.isArray(v) ? v[0] : v;
};

/** Imitates a provider without moving any money. Its events are signed and verified like real ones. */
export class MockProvider implements PaymentProvider {
  readonly name = 'mock';
  /** Set by the webhook service: how the pretend provider reaches our webhook. */
  deliver: (raw: Buffer, headers: Headers) => Promise<unknown> = async () => {};
  constructor(private readonly secret: string) {}

  async createCheckout(r: CheckoutRequest) {
    return { mandateRef: `mock_mandate_${randomUUID()}`, checkoutUrl: `/checkout/${r.paymentId}` };
  }
  async cancelMandate() {}
  async refund(r: { refundId: string; providerPaymentId: string; amountPaise: number }) {
    const providerRefundId = `mock_refund_${r.refundId}`;
    await this.emit({
      type: 'refund.processed',
      providerPaymentId: r.providerPaymentId,
      amountPaise: r.amountPaise,
      refundId: r.refundId,
      providerRefundId,
    });
    return { providerRefundId };
  }
  sign(raw: Buffer) {
    return hmac(this.secret, raw);
  }
  async emit(event: Omit<PaymentEvent, 'eventId'>) {
    const raw = Buffer.from(
      JSON.stringify({ eventId: `mock_evt_${randomUUID()}`, currency: 'INR', ...event }),
    );
    await this.deliver(raw, { 'x-mock-signature': this.sign(raw) });
  }
  /** Pretend fee: 2% plus 18% GST on the fee. */
  fees(amountPaise: number) {
    const feePaise = Math.round(amountPaise * 0.02);
    return { feePaise, feeTaxPaise: Math.round(feePaise * 0.18) };
  }
  parseWebhook(raw: Buffer, headers: Headers) {
    if (!safeEqual(header(headers, 'x-mock-signature') ?? '', this.sign(raw))) return null;
    return JSON.parse(raw.toString('utf8')) as PaymentEvent;
  }
}

interface RzpEntity {
  id: string;
  amount?: number;
  currency?: string;
  fee?: number | null;
  tax?: number | null;
  payment_id?: string;
  current_start?: number;
  current_end?: number;
  notes?: Record<string, string> | [];
}
interface RzpWebhook {
  event: string;
  payload: Partial<Record<'payment' | 'subscription' | 'refund' | 'dispute', { entity: RzpEntity }>>;
}

/**
 * Razorpay Subscriptions. Written from the public API documentation and covered by unit tests on
 * signatures and event mapping. It has NOT been run against a Razorpay account.
 */
export class RazorpayProvider implements PaymentProvider {
  readonly name = 'razorpay';
  constructor(
    private readonly keyId: string,
    private readonly keySecret: string,
    private readonly webhookSecret: string,
  ) {}

  private async call<T>(path: string, body: object): Promise<T> {
    const res = await fetch(`https://api.razorpay.com/v1${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Razorpay ${path.split('/')[1]} call failed with ${res.status}`);
    return (await res.json()) as T;
  }

  async createCheckout(r: CheckoutRequest) {
    const planRef =
      r.providerPlanRef ??
      (
        await this.call<{ id: string }>('/plans', {
          period: 'monthly',
          interval: 1,
          item: { name: r.planName, amount: r.amountPaise, currency: 'INR' },
          notes: { planId: r.planId },
        })
      ).id;
    const sub = await this.call<{ id: string; short_url: string }>('/subscriptions', {
      plan_id: planRef,
      total_count: 120,
      customer_notify: 1,
      notes: { membershipId: r.membershipId, paymentId: r.paymentId },
    });
    return { mandateRef: sub.id, checkoutUrl: sub.short_url, providerPlanRef: planRef };
  }
  async cancelMandate(ref: string, atPeriodEnd: boolean) {
    await this.call(`/subscriptions/${encodeURIComponent(ref)}/cancel`, {
      cancel_at_cycle_end: atPeriodEnd ? 1 : 0,
    });
  }
  async refund(r: { refundId: string; providerPaymentId: string; amountPaise: number }) {
    const out = await this.call<{ id: string }>(
      `/payments/${encodeURIComponent(r.providerPaymentId)}/refund`,
      { amount: r.amountPaise, notes: { refundId: r.refundId } },
    );
    return { providerRefundId: out.id };
  }
  parseWebhook(raw: Buffer, headers: Headers): PaymentEvent | null {
    if (!safeEqual(header(headers, 'x-razorpay-signature') ?? '', hmac(this.webhookSecret, raw))) return null;
    const body = JSON.parse(raw.toString('utf8')) as RzpWebhook;
    const { payment, subscription, refund, dispute } = Object.fromEntries(
      Object.entries(body.payload ?? {}).map(([k, v]) => [k, v?.entity]),
    ) as Partial<Record<string, RzpEntity>>;
    // Fall back to a content hash: the same bytes always give the same id.
    const eventId = header(headers, 'x-razorpay-event-id') ?? hmac('event', raw);
    const iso = (s?: number) => (s ? new Date(s * 1000).toISOString() : undefined);
    const base = {
      eventId,
      mandateRef: subscription?.id,
      providerPaymentId: payment?.id ?? refund?.payment_id ?? dispute?.payment_id,
      currency: payment?.currency ?? refund?.currency ?? dispute?.currency,
    };
    const notes = refund?.notes && !Array.isArray(refund.notes) ? refund.notes : {};
    switch (body.event) {
      case 'subscription.charged':
        // Razorpay's fee includes the GST, which it also reports separately.
        return {
          ...base,
          type: 'charge.succeeded',
          amountPaise: payment?.amount,
          feePaise: (payment?.fee ?? 0) - (payment?.tax ?? 0),
          feeTaxPaise: payment?.tax ?? 0,
          periodStart: iso(subscription?.current_start),
          periodEnd: iso(subscription?.current_end),
        };
      case 'subscription.pending':
      case 'subscription.halted':
        return { ...base, type: 'charge.failed', amountPaise: payment?.amount };
      case 'subscription.cancelled':
        return { ...base, type: 'mandate.revoked' };
      case 'refund.processed':
      case 'refund.failed':
        return {
          ...base,
          type: body.event,
          amountPaise: refund?.amount,
          providerRefundId: refund?.id,
          refundId: notes.refundId,
        };
      case 'payment.dispute.created':
        return { ...base, type: 'dispute.opened', disputeId: dispute?.id, amountPaise: dispute?.amount };
      case 'payment.dispute.won':
      case 'payment.dispute.lost':
        return {
          ...base,
          type: body.event === 'payment.dispute.won' ? 'dispute.won' : 'dispute.lost',
          disputeId: dispute?.id,
          amountPaise: dispute?.amount,
        };
      default:
        return { ...base, type: 'ignored' };
    }
  }
}

export function createProvider(c: AppConfig): PaymentProvider {
  return c.PAYMENT_PROVIDER === 'razorpay'
    ? new RazorpayProvider(c.RAZORPAY_KEY_ID!, c.RAZORPAY_KEY_SECRET!, c.RAZORPAY_WEBHOOK_SECRET!)
    : new MockProvider(c.MOCK_WEBHOOK_SECRET!);
}
