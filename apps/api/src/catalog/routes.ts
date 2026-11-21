import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import { notFound } from '../http/errors';
import { SERVICES, serviceDefinition } from './services';
import { PRICING_MODULES, computePricing, loadActiveRules, loadCommercialSettings } from '../pricing/engine';
import { formatByKey } from '../files/registry';

export async function serviceView(ctx: AppContext, slug: string) {
  const def = serviceDefinition(slug);
  const row = await ctx.db.service.findUnique({ where: { slug } });
  if (!def || !row || !row.isActive) return null;
  const module = PRICING_MODULES[slug];
  const rules = module ? await loadActiveRules(ctx.db, row.id, ctx.config.ALLOW_DEMO_PRICING) : null;
  let options: Record<string, unknown> | null = null;
  let leadTimes: { code: string; name: string; days: number }[] = [];
  if (module && rules) {
    const parsed = module.paramsSchema.safeParse(rules.params);
    if (parsed.success) {
      options = module.customerOptions(parsed.data);
      leadTimes = (parsed.data as any).leadTimes.map((l: any) => ({ code: l.code, name: l.name, days: l.days }));
    } else {
      ctx.logger.error({ slug, issues: parsed.error.issues }, 'published pricing params failed validation');
    }
  }
  return {
    slug: def.slug,
    name: def.name,
    category: def.category,
    summary: def.summary,
    defaultMode: def.defaultMode,
    /** True only when a valid, allowed rule version exists right now. */
    instantAvailable: def.defaultMode === 'INSTANT' && !!options,
    isDemoPricing: !!rules?.isDemo && !!options,
    currency: rules?.currency ?? null,
    fileRequired: def.fileRequired,
    quantityLabel: def.quantityLabel ?? 'Quantity',
    acceptedFormats: def.acceptedFormats.map((k) => {
      const f = formatByKey(k)!;
      return {
        key: f.key,
        label: f.label,
        extensions: f.extensions,
        support: f.support,
        note: f.note,
        maxMb: Math.min(f.maxMb, ctx.config.MAX_UPLOAD_MB),
        category: f.category,
        priced: !!def.pricedFormats?.includes(k),
      };
    }),
    requirements: def.requirements,
    options,
    leadTimes,
  };
}

/** Services whose price can be estimated from typed specifications alone, before any file. */
export const SPEC_ESTIMATE_SERVICES = new Set(['pcb-fabrication']);

const estimateBody = z.object({
  quantity: z.number().int().min(1).max(1_000_000),
  config: z.record(z.string(), z.unknown()),
  leadTime: z.string().max(40).optional(),
  country: z.string().length(2).toUpperCase().optional(),
});

export function catalogRoutes(ctx: AppContext, pricingLimiter: RequestHandler) {
  const r = Router();

  r.get('/', async (_req, res) => {
    const active = await ctx.db.service.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } });
    const list = await Promise.all(active.filter((s) => serviceDefinition(s.slug)).map((s) => serviceView(ctx, s.slug)));
    res.set('Cache-Control', 'public, max-age=60');
    res.json({
      services: list.filter(Boolean).map((s) => ({
        slug: s!.slug,
        name: s!.name,
        category: s!.category,
        summary: s!.summary,
        defaultMode: s!.defaultMode,
        instantAvailable: s!.instantAvailable,
        fileRequired: s!.fileRequired,
      })),
    });
  });

  r.get('/:slug', async (req, res) => {
    const view = await serviceView(ctx, String(req.params.slug));
    if (!view) throw notFound('Service');
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ service: view });
  });

  /**
   * Public estimate from typed specifications (no file, no account), like the
   * board calculator buyers know from PCB sites. The server prices it from the
   * published rules; the result is always a labelled estimate range, never an
   * instant quote, and the internal trace never leaves the server.
   */
  r.post('/:slug/estimate', pricingLimiter, async (req, res) => {
    const slug = String(req.params.slug);
    const def = serviceDefinition(slug);
    const module = PRICING_MODULES[slug];
    if (!def || !module || !SPEC_ESTIMATE_SERVICES.has(slug)) throw notFound('Service');
    const body = estimateBody.parse(req.body ?? {});
    const row = await ctx.db.service.findUnique({ where: { slug } });
    const rules = row?.isActive ? await loadActiveRules(ctx.db, row.id, ctx.config.ALLOW_DEMO_PRICING) : null;
    const params = rules ? module.paramsSchema.safeParse(rules.params) : null;
    if (!rules || !params?.success) {
      res.json({
        state: 'unavailable',
        reason: 'Price estimates are not available right now. Upload your files and an engineer will price them.',
      });
      return;
    }
    const settings = await loadCommercialSettings(ctx.db);
    const { outcome } = computePricing(
      module,
      { ...rules, params: params.data },
      [{ id: 'estimate', name: def.name, quantity: body.quantity, config: body.config, analysis: null, specOnly: true }],
      { leadTime: body.leadTime },
      settings,
      { country: body.country ?? null },
    );
    res.set('Cache-Control', 'no-store');
    res.json({ state: 'priced', outcome });
  });

  return r;
}

export async function syncServiceCatalog(ctx: Pick<AppContext, 'db'>) {
  for (const s of SERVICES) {
    await ctx.db.service.upsert({
      where: { slug: s.slug },
      create: {
        slug: s.slug,
        name: s.name,
        category: s.category,
        defaultMode: s.defaultMode,
        summary: s.summary,
        acceptedFormats: s.acceptedFormats,
        sortOrder: s.sortOrder,
      },
      update: {
        name: s.name,
        category: s.category,
        defaultMode: s.defaultMode,
        summary: s.summary,
        acceptedFormats: s.acceptedFormats,
        sortOrder: s.sortOrder,
      },
    });
  }
}
