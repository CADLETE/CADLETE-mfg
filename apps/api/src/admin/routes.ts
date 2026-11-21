import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import type { Prisma } from '../generated/prisma/client';
import { requireStaff } from '../auth/actor';
import { badRequest, conflict, notFound } from '../http/errors';
import { audit } from '../audit';
import { PRICING_MODULES, DEFAULT_SETTINGS } from '../pricing/engine';
import { approvalSettingsSchema, DEFAULT_APPROVALS, DEFAULT_PAYMENTS, loadSetting, paymentSettingsSchema } from '../quotes/manage';
import { DEFAULT_OWNERSHIP, ownershipSettingsSchema } from '../ownership/service';
import { DEFAULT_TOOLING, toolingSettingsSchema } from '../tooling/service';
import { DEFAULT_DUTIES, dutiesSettingsSchema } from '../delivery/service';

const uuid = z.string().uuid();

/** /api/v1/admin: pricing rules, commercial settings and the audit log. Admin console only. */
export function adminRoutes(ctx: AppContext) {
  const r = Router();
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  // ------------------------------------------------------------ commercial settings

  const taxRule = z.object({
    country: z.string().length(2).toUpperCase(),
    label: z.string().min(1).max(40),
    ratePct: z.number().min(0).max(50),
  });
  const commercial = z.object({ taxRules: z.array(taxRule).max(50), untaxedNote: z.string().max(300) });

  r.get('/settings/commercial', async (req, res) => {
    requireStaff(req, 'pricing:read');
    const row = await ctx.db.setting.findUnique({ where: { key: 'commercial' } });
    res.json({ settings: { ...DEFAULT_SETTINGS, ...((row?.value as object) ?? {}) }, updatedAt: row?.updatedAt ?? null });
  });

  r.put('/settings/commercial', async (req, res) => {
    const me = requireStaff(req, 'pricing:manage');
    const value = commercial.parse(req.body);
    await ctx.db.setting.upsert({
      where: { key: 'commercial' },
      create: { key: 'commercial', value, updatedById: me.userId },
      update: { value, updatedById: me.userId },
    });
    await audit(ctx.db, req, 'settings.commercial_updated', 'Setting', 'commercial', value);
    res.json({ ok: true });
  });

  // ------------------------------------------------------------ pricing console

  r.get('/pricing', async (req, res) => {
    requireStaff(req, 'pricing:read');
    const services = await ctx.db.service.findMany({
      where: { slug: { in: Object.keys(PRICING_MODULES) } },
      include: {
        pricingVersions: {
          orderBy: { version: 'desc' },
          select: {
            id: true,
            version: true,
            status: true,
            isDemo: true,
            currency: true,
            effectiveFrom: true,
            publishedAt: true,
            createdAt: true,
            notes: true,
          },
        },
      },
      orderBy: { sortOrder: 'asc' },
    });
    res.json({ services: services.map((s) => ({ slug: s.slug, name: s.name, versions: s.pricingVersions })) });
  });

  async function versionFor(slug: string, id: string) {
    if (!uuid.safeParse(id).success) throw notFound('Pricing version');
    const v = await ctx.db.pricingRuleVersion.findFirst({ where: { id, service: { slug } }, include: { service: true } });
    if (!v) throw notFound('Pricing version');
    return v;
  }

  r.get('/pricing/:slug/versions/:id', async (req, res) => {
    requireStaff(req, 'pricing:read');
    res.json({ version: await versionFor(String(req.params.slug), String(req.params.id)) });
  });

  r.post('/pricing/:slug/versions', async (req, res) => {
    const me = requireStaff(req, 'pricing:manage');
    const slug = String(req.params.slug);
    const module = PRICING_MODULES[slug];
    if (!module) throw notFound('Pricing module');
    const body = z
      .object({
        basedOnVersionId: uuid.optional(),
        currency: z.string().length(3).toUpperCase().optional(),
        notes: z.string().max(1000).optional(),
      })
      .parse(req.body);
    const service = await ctx.db.service.findUniqueOrThrow({ where: { slug } });
    const base = body.basedOnVersionId ? await versionFor(slug, body.basedOnVersionId) : null;
    if (!base) throw badRequest('Start a new version from an existing one (basedOnVersionId).');
    const created = await ctx.db.$transaction(async (tx) => {
      const last = await tx.pricingRuleVersion.findFirst({ where: { serviceId: service.id }, orderBy: { version: 'desc' } });
      const v = await tx.pricingRuleVersion.create({
        data: {
          serviceId: service.id,
          version: (last?.version ?? 0) + 1,
          status: 'DRAFT',
          // Copying demo numbers keeps the demo flag until an admin explicitly confirms real rates on publish.
          isDemo: base.isDemo,
          currency: body.currency ?? base.currency,
          params: base.params as Prisma.InputJsonValue,
          notes: body.notes ?? null,
          createdById: me.userId,
        },
      });
      await audit(tx, req, 'pricing.version_created', 'PricingRuleVersion', v.id, { slug, basedOn: base.id });
      return v;
    });
    res.status(201).json({ version: created });
  });

  r.put('/pricing/:slug/versions/:id', async (req, res) => {
    requireStaff(req, 'pricing:manage');
    const slug = String(req.params.slug);
    const v = await versionFor(slug, String(req.params.id));
    if (v.status !== 'DRAFT') throw conflict('Published versions are immutable. Create a new version instead.');
    const body = z
      .object({ params: z.unknown(), currency: z.string().length(3).toUpperCase().optional(), notes: z.string().max(1000).optional() })
      .parse(req.body);
    const parsed = PRICING_MODULES[slug]!.paramsSchema.safeParse(body.params);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'validation_failed',
          message: 'Pricing parameters are invalid.',
          details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      });
      return;
    }
    const updated = await ctx.db.pricingRuleVersion.update({
      where: { id: v.id },
      data: {
        params: parsed.data as Prisma.InputJsonValue,
        ...(body.currency ? { currency: body.currency } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
      },
    });
    await audit(ctx.db, req, 'pricing.version_updated', 'PricingRuleVersion', v.id);
    res.json({ version: updated });
  });

  r.post('/pricing/:slug/versions/:id/publish', async (req, res) => {
    const me = requireStaff(req, 'pricing:manage');
    const slug = String(req.params.slug);
    const v = await versionFor(slug, String(req.params.id));
    if (v.status !== 'DRAFT') throw conflict('Only draft versions can be published.');
    const body = z
      .object({ effectiveFrom: z.coerce.date().optional(), confirmRealRates: z.boolean().default(false) })
      .parse(req.body ?? {});
    const parsed = PRICING_MODULES[slug]!.paramsSchema.safeParse(v.params);
    if (!parsed.success) throw badRequest('Fix the parameter errors before publishing.');
    if (ctx.config.isProduction && v.isDemo && !body.confirmRealRates) {
      throw badRequest('This version still contains demonstration numbers. Confirm that every rate is a real CADLETE rate to publish it.');
    }
    const published = await ctx.db.pricingRuleVersion.update({
      where: { id: v.id },
      data: {
        status: 'PUBLISHED',
        isDemo: body.confirmRealRates ? false : v.isDemo,
        effectiveFrom: body.effectiveFrom ?? new Date(),
        publishedAt: new Date(),
        publishedById: me.userId,
      },
    });
    await audit(ctx.db, req, 'pricing.version_published', 'PricingRuleVersion', v.id, {
      slug,
      isDemo: published.isDemo,
      effectiveFrom: published.effectiveFrom,
    });
    res.json({ version: published });
  });

  r.post('/pricing/:slug/versions/:id/archive', async (req, res) => {
    requireStaff(req, 'pricing:manage');
    const v = await versionFor(String(req.params.slug), String(req.params.id));
    const archived = await ctx.db.pricingRuleVersion.update({ where: { id: v.id }, data: { status: 'ARCHIVED' } });
    await audit(ctx.db, req, 'pricing.version_archived', 'PricingRuleVersion', v.id);
    res.json({ version: archived });
  });

  // ------------------------------------------------------------ audit log

  r.get('/audit-logs', async (req, res) => {
    requireStaff(req, 'audit:read');
    const q = z
      .object({
        entityType: z.string().max(60).optional(),
        entityId: z.string().max(80).optional(),
        page: z.coerce.number().int().min(1).default(1),
      })
      .parse(req.query);
    const where = { ...(q.entityType ? { entityType: q.entityType } : {}), ...(q.entityId ? { entityId: q.entityId } : {}) };
    const [total, logs] = await Promise.all([
      ctx.db.auditLog.count({ where }),
      ctx.db.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: 50, skip: (q.page - 1) * 50 }),
    ]);
    // Name the people behind the entries so the log can be read without looking ids up.
    // `actor` did it; `subject` is the account an entry is about. A sign-in has
    // no actor yet (nobody is signed in while it happens), only a subject.
    const isUuid = (v: string | null): v is string => !!v && uuid.safeParse(v).success;
    const userIds = [
      ...new Set([
        ...logs.filter((l) => l.actorType === 'USER').map((l) => l.actorId),
        ...logs.filter((l) => l.entityType === 'User').map((l) => l.entityId),
      ]),
    ].filter(isUuid);
    const users = userIds.length
      ? await ctx.db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true, kind: true } })
      : [];
    const byId = new Map(users.map((u) => [u.id, u]));
    res.json({
      total,
      page: q.page,
      pageSize: 50,
      logs: logs.map((l) => ({
        ...l,
        actor: l.actorType === 'USER' && l.actorId ? (byId.get(l.actorId) ?? null) : null,
        subject: l.entityType === 'User' && l.entityId ? (byId.get(l.entityId) ?? null) : null,
      })),
    });
  });

  // ------------------------------------------------------------ settings

  for (const [key, schema, fallback] of [
    ['approvals', approvalSettingsSchema, DEFAULT_APPROVALS],
    ['payments', paymentSettingsSchema, DEFAULT_PAYMENTS],
    ['ownership', ownershipSettingsSchema, DEFAULT_OWNERSHIP],
    ['tooling', toolingSettingsSchema, DEFAULT_TOOLING],
    ['duties', dutiesSettingsSchema, DEFAULT_DUTIES],
  ] as const) {
    r.get(`/settings/${key}`, async (req, res) => {
      requireStaff(req, 'pricing:read');
      res.json({ settings: await loadSetting(ctx.db, key, fallback as object) });
    });
    r.put(`/settings/${key}`, async (req, res) => {
      const me = requireStaff(req, 'pricing:manage');
      const value = (schema as z.ZodTypeAny).parse(req.body) as Record<string, unknown>;
      await ctx.db.setting.upsert({
        where: { key },
        create: { key, value: value as Prisma.InputJsonValue, updatedById: me.userId },
        update: { value: value as Prisma.InputJsonValue, updatedById: me.userId },
      });
      await audit(ctx.db, req, `settings.${key}_updated`, 'Setting', key, value);
      res.json({ ok: true });
    });
  }

  return r;
}
