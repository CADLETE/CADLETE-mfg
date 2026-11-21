import express, { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import { requireUser } from '../auth/actor';
import { notFound } from '../http/errors';
import { trackOf } from '@cadlete/shared';
import { jobTitle, orderRow, requestRowInclude } from '../home/rows';
import { acceptBody, acceptQuote, createPaymentIntent, handleRazorpayWebhook, verifyBody, verifyCheckout } from './service';
import {
  addCustomerDocument,
  customerDocumentBody,
  decideSample,
  deliveryBody,
  deliveryEditable,
  orderExtras,
  sampleDecisionBody,
  updateDelivery,
} from './fulfilment';
import { DEFAULT_PAYMENTS, loadSetting } from '../quotes/manage';
import { bankDetailsFor } from './terms';

const uuid = z.string().uuid();
const n = (d: { toFixed: (p: number) => string } | null) => (d === null ? null : d.toFixed(2));

export function orderCustomerDto(o: any) {
  return {
    id: o.id,
    reference: o.reference,
    status: o.status,
    paymentStatus: o.paymentStatus,
    currency: o.currency,
    grandTotal: n(o.grandTotal),
    amountDueNow: n(o.amountDueNow),
    amountPaid: n(o.amountPaid),
    /** Agreed days after the invoice to pay the balance; null when the balance is due before dispatch. */
    paymentDays: o.paymentDays ?? null,
    poNumber: o.poNumber,
    paymentRoute: o.paymentRoute ?? null,
    shippingAddress: o.shippingAddress,
    billing: o.billing ?? null,
    deliveryNote: o.deliveryNote ?? null,
    quoteId: o.quoteId,
    quoteRequestId: o.quoteRequestId,
    createdAt: o.createdAt,
    items: (o.items ?? []).map((i: any) => ({
      id: i.id,
      kind: i.kind,
      title: i.title,
      description: i.description,
      quantity: i.quantity.toFixed(0),
      unitPrice: n(i.unitPrice),
      total: n(i.total),
      specs: i.specs,
    })),
    // Internal events never reach customers.
    timeline: (o.events ?? [])
      .filter((e: any) => !e.isInternal)
      .map((e: any) => ({
        id: e.id,
        status: e.status,
        title: e.title,
        note: e.note,
        videoUrl: e.videoUrl ?? null,
        createdAt: e.createdAt,
      })),
  };
}

export function orderRoutes(ctx: AppContext) {
  const r = Router();
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  r.get('/', async (req, res) => {
    const me = requireUser(req);
    const orders = await ctx.db.order.findMany({ where: { companyId: { in: me.companyIds } }, orderBy: { createdAt: 'desc' }, take: 100 });
    const requestIds = [...new Set(orders.map((o) => o.quoteRequestId).filter((x): x is string => !!x))];
    const requests = requestIds.length
      ? await ctx.db.quoteRequest.findMany({ where: { id: { in: requestIds } }, include: requestRowInclude })
      : [];
    const byId = new Map(requests.map((q) => [q.id, q]));
    res.json({
      orders: orders.map((o) => ({ ...orderCustomerDto(o), ...orderRow(o, o.quoteRequestId ? byId.get(o.quoteRequestId) : undefined) })),
    });
  });

  r.get('/:id', async (req, res) => {
    const me = requireUser(req);
    if (!uuid.safeParse(req.params.id).success) throw notFound('Order');
    const o = await ctx.db.order.findFirst({
      where: { id: req.params.id, companyId: { in: me.companyIds } },
      include: {
        items: { orderBy: { sortOrder: 'asc' } },
        events: { orderBy: { createdAt: 'asc' } },
        quoteRequest: {
          select: {
            id: true,
            reference: true,
            status: true,
            service: { select: { slug: true, name: true } },
            project: { select: { id: true, name: true } },
            items: { select: { name: true }, orderBy: { sortOrder: 'asc' } },
          },
        },
      },
    });
    if (!o) throw notFound('Order');
    const q = o.quoteRequest;
    const [extras, terms] = await Promise.all([orderExtras(ctx.db, o.id, true), loadSetting(ctx.db, 'payments', DEFAULT_PAYMENTS)]);
    const dto = orderCustomerDto(o);
    const { stageMedia, ...rest } = extras;
    res.json({
      order: { ...dto, timeline: dto.timeline.map((e: { id: string }) => ({ ...e, media: stageMedia[e.id] ?? [] })) },
      ...rest,
      /** The delivery address can still be changed by the customer. */
      deliveryEditable: deliveryEditable(o.status),
      /** Where to send a bank transfer. Empty until finance has entered the account. */
      bankDetails: bankDetailsFor(terms, o.currency),
      /** The job this order belongs to: its request, what it is called and where it stands. */
      job: q
        ? { id: q.id, reference: q.reference, title: jobTitle(q.items, q.service.name), service: q.service, project: q.project }
        : null,
      track: trackOf({
        requestStatus: q?.status ?? 'CONVERTED',
        order: {
          status: o.status,
          amountDueNow: o.amountDueNow.toFixed(2),
          amountPaid: o.amountPaid.toFixed(2),
          heldFrom: o.events.filter((e) => e.status && e.status !== 'ON_HOLD').at(-1)?.status ?? null,
          sampleWaiting: extras.samples.length ? extras.samples.at(-1)!.status === 'WAITING' : true,
        },
      }),
      paymentsEnabled: !!ctx.payments,
    });
  });

  r.patch('/:id/delivery', async (req, res) => {
    await updateDelivery(ctx, req, String(req.params.id), deliveryBody.parse(req.body));
    res.json({ ok: true });
  });

  r.post('/:id/documents', async (req, res) => {
    const id = await addCustomerDocument(ctx, req, String(req.params.id), customerDocumentBody.parse(req.body));
    res.status(201).json({ id });
  });

  r.post('/:id/samples/:sampleId/decision', async (req, res) => {
    await decideSample(ctx, req, String(req.params.id), String(req.params.sampleId), sampleDecisionBody.parse(req.body));
    res.json({ ok: true });
  });

  r.post('/:id/payments', async (req, res) => {
    res.json(await createPaymentIntent(ctx, req, String(req.params.id)));
  });

  r.post('/:id/payments/verify', async (req, res) => {
    res.json(await verifyCheckout(ctx, req, String(req.params.id), verifyBody.parse(req.body)));
  });

  return r;
}

/** /api/v1/billing: what the company has ordered, paid and still owes, with its payments and commercial documents. */
export function billingRoutes(ctx: AppContext) {
  const r = Router();
  r.get('/', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const me = requireUser(req);
    const orders = await ctx.db.order.findMany({
      where: { companyId: { in: me.companyIds }, status: { not: 'CANCELLED' } },
      orderBy: { createdAt: 'desc' },
      take: 500,
      include: {
        payments: { where: { status: { in: ['CAPTURED', 'REFUNDED'] } }, orderBy: { createdAt: 'desc' } },
        documents: {
          where: { visibleToCustomer: true, kind: { in: ['INVOICE', 'PROFORMA_INVOICE', 'PURCHASE_ORDER'] } },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    const fileIds = orders.flatMap((o) => o.documents.map((d) => d.fileId));
    const files = fileIds.length
      ? await ctx.db.fileAsset.findMany({ where: { id: { in: fileIds }, deletedAt: null }, select: { id: true, originalName: true } })
      : [];
    const fileName = new Map(files.map((f) => [f.id, f.originalName]));
    // Totals are kept per currency: amounts in different currencies are never added together.
    const totals = new Map<string, { currency: string; ordered: number; paid: number; dueNow: number }>();
    for (const o of orders) {
      const t = totals.get(o.currency) ?? { currency: o.currency, ordered: 0, paid: 0, dueNow: 0 };
      t.ordered += Number(o.grandTotal);
      t.paid += Number(o.amountPaid);
      t.dueNow += Math.max(0, Number(o.amountDueNow) - Number(o.amountPaid));
      totals.set(o.currency, t);
    }
    res.json({
      totals: [...totals.values()].map((t) => ({
        currency: t.currency,
        ordered: t.ordered.toFixed(2),
        paid: t.paid.toFixed(2),
        dueNow: t.dueNow.toFixed(2),
        balance: (t.ordered - t.paid).toFixed(2),
      })),
      orders: orders.map((o) => ({
        id: o.id,
        reference: o.reference,
        poNumber: o.poNumber,
        status: o.status,
        paymentStatus: o.paymentStatus,
        currency: o.currency,
        grandTotal: o.grandTotal.toFixed(2),
        amountPaid: o.amountPaid.toFixed(2),
        dueNow: Math.max(0, Number(o.amountDueNow) - Number(o.amountPaid)).toFixed(2),
        createdAt: o.createdAt,
      })),
      payments: orders
        .flatMap((o) =>
          o.payments.map((p) => ({
            id: p.id,
            order: { id: o.id, reference: o.reference },
            amount: p.amount.toFixed(2),
            currency: p.currency,
            status: p.status,
            method: p.method,
            reference: p.reference,
            at: p.capturedAt ?? p.createdAt,
          })),
        )
        .sort((a, b) => b.at.getTime() - a.at.getTime()),
      documents: orders
        .flatMap((o) =>
          o.documents
            .filter((d) => fileName.has(d.fileId))
            .map((d) => ({
              id: d.id,
              order: { id: o.id, reference: o.reference },
              kind: d.kind,
              title: d.title,
              fileId: d.fileId,
              fileName: fileName.get(d.fileId)!,
              createdAt: d.createdAt,
            })),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
    });
  });
  return r;
}

export function quoteAcceptRoute(ctx: AppContext) {
  return async (req: express.Request, res: express.Response) => {
    const order = await acceptQuote(ctx, req, String(req.params.id), acceptBody.parse(req.body));
    res.status(201).json({ order: orderCustomerDto(order) });
  };
}

/** Mounted before the JSON parser and outside the CSRF guard: the provider
 * signs the raw body, and server-to-server calls carry no browser origin. */
export function paymentWebhookRoutes(ctx: AppContext) {
  const r = Router();
  r.post('/razorpay', express.raw({ type: 'application/json', limit: '256kb' }), async (req, res) => {
    const out = await handleRazorpayWebhook(ctx, req.body as Buffer, req.get('x-razorpay-signature'), req.get('x-razorpay-event-id'));
    res.json({ ok: true, ...out });
  });
  return r;
}
