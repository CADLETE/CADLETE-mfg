import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import { requireStaff } from '../auth/actor';
import { roleHas } from '../auth/rbac';
import { forbidden, notFound } from '../http/errors';
import { audit } from '../audit';

/**
 * /api/v1/staff: supplier routing. CADLETE's partner workshops and the
 * production route of each order: made in the CADLETE factory or with a
 * partner, the partner's purchase order number, due date and cost.
 *
 * Internal only. Customers deal with CADLETE alone ("Made by CADLETE"), so
 * nothing here is ever part of a customer response, and the cost a partner
 * charges is shown only to roles that may see costs.
 */

const uuid = z.string().uuid();
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

export const supplierBody = z.object({
  name: z.string().trim().min(2).max(120),
  city: z.string().trim().max(80).nullable().optional(),
  country: z
    .string()
    .trim()
    .length(2)
    .regex(/^[A-Za-z]{2}$/)
    .toUpperCase()
    .default('IN'),
  /** Service slugs the partner makes, for example cnc-machining. */
  services: z.array(z.string().max(60)).max(30).default([]),
  contactName: z.string().trim().max(120).nullable().optional(),
  email: z.string().trim().email().max(200).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  ndaSigned: z.boolean().default(false),
  ndaUntil: z.string().regex(isoDate).nullable().optional(),
  /** CADLETE's own rating, 1 to 5. */
  rating: z.number().int().min(1).max(5).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  active: z.boolean().default(true),
});

const routingBody = z.object({
  /** Null: made in the CADLETE factory. */
  supplierId: z.string().uuid().nullable(),
  supplierPo: z.string().trim().max(60).nullable().optional(),
  supplierDueAt: z.string().regex(isoDate).nullable().optional(),
  supplierCost: z.number().min(0).max(1_000_000_000).nullable().optional(),
  supplierCurrency: z.string().length(3).toUpperCase().nullable().optional(),
  routingNote: z.string().trim().max(1000).nullable().optional(),
});

const date = (d: string | null | undefined) => (d ? new Date(`${d}T00:00:00Z`) : null);

export function supplierDto(s: {
  id: string;
  name: string;
  city: string | null;
  country: string;
  services: string[];
  contactName: string | null;
  email: string | null;
  phone: string | null;
  ndaSigned: boolean;
  ndaUntil: Date | null;
  rating: number | null;
  notes: string | null;
  active: boolean;
}) {
  return {
    id: s.id,
    name: s.name,
    city: s.city,
    country: s.country,
    services: s.services,
    contactName: s.contactName,
    email: s.email,
    phone: s.phone,
    ndaSigned: s.ndaSigned,
    ndaUntil: s.ndaUntil ? s.ndaUntil.toISOString().slice(0, 10) : null,
    ndaExpired: !!s.ndaUntil && s.ndaUntil.getTime() < Date.now(),
    rating: s.rating,
    notes: s.notes,
    active: s.active,
  };
}

/** An order's production route, as the staff console shows it. */
export async function orderRouting(
  ctx: AppContext,
  o: {
    id: string;
    supplierId: string | null;
    supplierPo: string | null;
    supplierDueAt: Date | null;
    supplierCost: { toFixed: (n: number) => string } | null;
    supplierCurrency: string | null;
    routingNote: string | null;
  },
  canSeeCosts: boolean,
) {
  const supplier = o.supplierId ? await ctx.db.supplier.findUnique({ where: { id: o.supplierId } }) : null;
  return {
    madeBy: supplier ? 'SUPPLIER' : 'CADLETE',
    supplier: supplier
      ? { id: supplier.id, name: supplier.name, city: supplier.city, country: supplier.country, ndaSigned: supplier.ndaSigned }
      : null,
    supplierPo: o.supplierPo,
    supplierDueAt: o.supplierDueAt ? o.supplierDueAt.toISOString().slice(0, 10) : null,
    routingNote: o.routingNote,
    ...(canSeeCosts ? { supplierCost: o.supplierCost ? o.supplierCost.toFixed(2) : null, supplierCurrency: o.supplierCurrency } : {}),
  };
}

export function staffSupplierRoutes(ctx: AppContext) {
  const r = Router();
  r.use(['/suppliers', '/orders/:id/routing'], (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  r.get('/suppliers', async (req, res) => {
    requireStaff(req, 'orders:read');
    const q = z.object({ service: z.string().max(60).optional(), all: z.enum(['1']).optional() }).parse(req.query);
    const rows = await ctx.db.supplier.findMany({
      where: { ...(q.all ? {} : { active: true }), ...(q.service ? { services: { has: q.service } } : {}) },
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
      take: 500,
    });
    const counts = await ctx.db.order.groupBy({
      by: ['supplierId'],
      where: { supplierId: { in: rows.map((s) => s.id) }, status: { notIn: ['CANCELLED', 'COMPLETED'] } },
      _count: { _all: true },
    });
    const open = new Map(counts.map((c) => [c.supplierId, c._count._all]));
    res.json({ suppliers: rows.map((s) => ({ ...supplierDto(s), openOrders: open.get(s.id) ?? 0 })) });
  });

  r.post('/suppliers', async (req, res) => {
    requireStaff(req, 'orders:manage');
    const body = supplierBody.parse(req.body ?? {});
    const s = await ctx.db.$transaction(async (tx) => {
      const created = await tx.supplier.create({ data: { ...body, ndaUntil: date(body.ndaUntil) } });
      await audit(tx, req, 'supplier.created', 'Supplier', created.id, { name: created.name });
      return created;
    });
    res.status(201).json({ supplier: supplierDto(s) });
  });

  r.put('/suppliers/:id', async (req, res) => {
    requireStaff(req, 'orders:manage');
    if (!uuid.safeParse(req.params.id).success) throw notFound('Supplier');
    const body = supplierBody.parse(req.body ?? {});
    const existing = await ctx.db.supplier.findUnique({ where: { id: req.params.id } });
    if (!existing) throw notFound('Supplier');
    const s = await ctx.db.$transaction(async (tx) => {
      const updated = await tx.supplier.update({ where: { id: existing.id }, data: { ...body, ndaUntil: date(body.ndaUntil) } });
      await audit(tx, req, 'supplier.updated', 'Supplier', existing.id, { name: updated.name, active: updated.active });
      return updated;
    });
    res.json({ supplier: supplierDto(s) });
  });

  /** Where an order is made. Cost needs the right to see costs. */
  r.put('/orders/:id/routing', async (req, res) => {
    const me = requireStaff(req, 'orders:manage');
    if (!uuid.safeParse(req.params.id).success) throw notFound('Order');
    const body = routingBody.parse(req.body ?? {});
    const canSeeCosts = roleHas(me.staffRole, 'pricing:view_costs');
    if (!canSeeCosts && (body.supplierCost !== undefined || body.supplierCurrency !== undefined))
      throw forbidden('Only roles that may see costs record what a partner charges.');
    const o = await ctx.db.order.findUnique({ where: { id: req.params.id } });
    if (!o) throw notFound('Order');
    if (body.supplierId) {
      const s = await ctx.db.supplier.findUnique({ where: { id: body.supplierId } });
      if (!s || !s.active) throw notFound('Supplier');
    }
    const toCadlete = body.supplierId === null;
    const updated = await ctx.db.$transaction(async (tx) => {
      const u = await tx.order.update({
        where: { id: o.id },
        data: {
          supplierId: body.supplierId,
          supplierPo: toCadlete ? null : (body.supplierPo ?? o.supplierPo),
          supplierDueAt: toCadlete ? null : body.supplierDueAt !== undefined ? date(body.supplierDueAt) : o.supplierDueAt,
          routingNote: body.routingNote !== undefined ? body.routingNote : o.routingNote,
          ...(canSeeCosts
            ? {
                supplierCost: toCadlete ? null : body.supplierCost !== undefined ? body.supplierCost : o.supplierCost,
                supplierCurrency: toCadlete ? null : body.supplierCurrency !== undefined ? body.supplierCurrency : o.supplierCurrency,
              }
            : {}),
        },
      });
      await audit(tx, req, 'order.routed', 'Order', o.id, { supplierId: body.supplierId, supplierPo: u.supplierPo });
      return u;
    });
    res.json({ routing: await orderRouting(ctx, updated, canSeeCosts) });
  });

  return r;
}
