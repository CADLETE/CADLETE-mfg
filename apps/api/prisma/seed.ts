/**
 * Development seed. Safe to re-run. Refuses to run in production.
 *   - syncs the service catalogue
 *   - publishes DEMO pricing versions (flagged isDemo) for the instant services
 *   - creates a staff admin account if SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD are set
 */
import { buildContext } from '../src/bootstrap';
import { syncServiceCatalog } from '../src/catalog/routes';
import { DEMO_PARAMS } from '../src/pricing/demo-params';
import { PRICING_MODULES } from '../src/pricing/engine';
import { hashPassword } from '../src/auth/service';

const ctx = buildContext();
if (ctx.config.isProduction) {
  console.error('Refusing to seed demo data into a production database.');
  process.exit(1);
}

await syncServiceCatalog(ctx);

for (const [slug, params] of Object.entries(DEMO_PARAMS)) {
  PRICING_MODULES[slug]!.paramsSchema.parse(params); // demo data must satisfy the real schema
  const service = await ctx.db.service.findUniqueOrThrow({ where: { slug } });
  const existing = await ctx.db.pricingRuleVersion.findFirst({ where: { serviceId: service.id, isDemo: true } });
  if (existing) {
    console.log(`pricing: ${slug} already has demo version v${existing.version}`);
    continue;
  }
  const last = await ctx.db.pricingRuleVersion.findFirst({ where: { serviceId: service.id }, orderBy: { version: 'desc' } });
  await ctx.db.pricingRuleVersion.create({
    data: {
      serviceId: service.id,
      version: (last?.version ?? 0) + 1,
      status: 'PUBLISHED',
      isDemo: true,
      currency: 'INR',
      params: params as object,
      notes: 'DEMONSTRATION DATA. Not CADLETE rates. Replace with real rates and publish a new version.',
      publishedAt: new Date(),
    },
  });
  console.log(`pricing: published DEMO version for ${slug}`);
}

const commercial = await ctx.db.setting.findUnique({ where: { key: 'commercial' } });
if (!commercial) {
  await ctx.db.setting.create({
    data: {
      key: 'commercial',
      value: {
        // Finance to confirm: GST rate and treatment (IGST vs CGST+SGST, exports under LUT) per product HSN.
        taxRules: [{ country: 'IN', label: 'GST', ratePct: 18 }],
        untaxedNote: 'Export orders are usually zero-rated; taxes are confirmed on your final quotation.',
      },
    },
  });
  console.log('settings: commercial defaults created (GST 18% for India, confirm with finance)');
}

const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.SEED_ADMIN_PASSWORD;
if (email && password) {
  const exists = await ctx.db.user.findUnique({ where: { email } });
  if (!exists) {
    await ctx.db.user.create({
      data: {
        email,
        name: process.env.SEED_ADMIN_NAME ?? 'CADLETE Admin',
        passwordHash: await hashPassword(password),
        kind: 'STAFF',
        staffRole: 'SUPER_ADMIN',
        emailVerifiedAt: new Date(),
      },
    });
    console.log(`staff: created super admin ${email}`);
  }
}

await ctx.db.$disconnect();
