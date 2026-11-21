import { Router } from 'express';
import { z } from 'zod';
import { STAFF_ROLES } from '@cadlete/shared';
import { emailSchema } from '@cadlete/shared/schemas';
import type { AppContext } from '../context';
import { appUrl } from '../config';
import type { Prisma } from '../generated/prisma/client';
import { requireStaff } from '../auth/actor';
import { issueEmailToken, normalizeEmail } from '../auth/service';
import { DEFAULT_SECURITY, loadSecurity, resetMfaFor, securitySettingsSchema } from '../auth/mfa';
import { badRequest, conflict, notFound } from '../http/errors';
import { audit } from '../audit';
import { enqueue } from '../jobs/queue';
import { isAway, openJobCounts } from '../ownership/service';

const uuid = z.string().uuid();
const ROLE_LABEL: Record<(typeof STAFF_ROLES)[number], string> = {
  SALES: 'Sales',
  ENGINEER: 'Engineer',
  PRODUCTION_MANAGER: 'Production manager',
  QUALITY_CONTROL: 'Quality control',
  FINANCE: 'Finance',
  ADMIN: 'Administrator',
  SUPER_ADMIN: 'Super administrator',
};

const createBody = z.object({ name: z.string().trim().min(2).max(120), email: emailSchema, role: z.enum(STAFF_ROLES) });
const patchBody = z.object({
  role: z.enum(STAFF_ROLES).optional(),
  isActive: z.boolean().optional(),
  name: z.string().trim().min(2).max(120).optional(),
});

/**
 * /api/v1/admin/staff-users: CADLETE's own team. Only a super administrator
 * creates staff accounts and changes roles. A new account gets an email link
 * to choose its own password; nobody else ever knows it.
 */
export function staffUserRoutes(ctx: AppContext) {
  const r = Router();
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  async function sendSetupLink(tx: Prisma.TransactionClient, user: { id: string; name: string; email: string }, role: string) {
    const token = await issueEmailToken(ctx, tx, user.id, 'ACCOUNT_SETUP');
    await enqueue(tx, 'email.send', {
      template: 'staff-invite',
      to: user.email,
      data: { name: user.name, role, link: appUrl(ctx.config, 'staff', `/reset-password/?token=${token}`) },
    });
  }

  r.get('/staff-users', async (req, res) => {
    requireStaff(req, 'audit:read');
    const users = await ctx.db.user.findMany({
      where: { kind: 'STAFF' },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        email: true,
        staffRole: true,
        isActive: true,
        lastLoginAt: true,
        totpEnabledAt: true,
        passwordHash: true,
        createdAt: true,
        engineerProfile: true,
      },
    });
    const [services, open] = await Promise.all([
      ctx.db.service.findMany({ where: { isActive: true }, select: { slug: true, name: true }, orderBy: { sortOrder: 'asc' } }),
      openJobCounts(ctx.db),
    ]);
    res.json({
      security: await loadSecurity(ctx.db),
      roles: STAFF_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] })),
      services,
      users: users.map(({ passwordHash, totpEnabledAt, engineerProfile, ...u }) => ({
        ...u,
        engineerProfile,
        away: isAway(engineerProfile),
        openJobs: open.get(u.id) ?? 0,
        // Never the hash itself: only whether the person has chosen a password yet.
        passwordSet: !!passwordHash,
        mfaEnabled: !!totpEnabledAt,
      })),
    });
  });

  r.post('/staff-users', async (req, res) => {
    const me = requireStaff(req, 'users:manage');
    const body = createBody.parse(req.body);
    const email = normalizeEmail(body.email);
    if (await ctx.db.user.findUnique({ where: { email } })) throw conflict('An account with this email already exists.');
    const user = await ctx.db.$transaction(async (tx) => {
      const u = await tx.user.create({
        data: { email, name: body.name, kind: 'STAFF', staffRole: body.role, emailVerifiedAt: new Date() },
      });
      await sendSetupLink(tx, u, ROLE_LABEL[body.role]);
      await audit(tx, req, 'staff.created', 'User', u.id, { role: body.role, by: me.userId });
      return u;
    });
    res.status(201).json({ id: user.id });
  });

  r.patch('/staff-users/:id', async (req, res) => {
    const me = requireStaff(req, 'users:manage');
    const body = patchBody.parse(req.body);
    if (!uuid.safeParse(req.params.id).success) throw notFound('Staff member');
    const u = await ctx.db.user.findFirst({ where: { id: req.params.id, kind: 'STAFF' } });
    if (!u) throw notFound('Staff member');
    if (u.id === me.userId && (body.isActive === false || (body.role && body.role !== u.staffRole))) {
      throw badRequest('You cannot change your own role or switch off your own account. Ask another super administrator.');
    }
    const losingSuper = u.staffRole === 'SUPER_ADMIN' && ((body.role && body.role !== 'SUPER_ADMIN') || body.isActive === false);
    if (losingSuper) {
      const supers = await ctx.db.user.count({ where: { kind: 'STAFF', staffRole: 'SUPER_ADMIN', isActive: true } });
      if (supers <= 1) throw conflict('There must always be one active super administrator.');
    }
    await ctx.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: u.id },
        data: {
          ...(body.name ? { name: body.name } : {}),
          ...(body.role ? { staffRole: body.role } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
        },
      });
      // A switched-off account is signed out everywhere at once. A role change applies on the next request.
      if (body.isActive === false)
        await tx.session.updateMany({ where: { userId: u.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await audit(tx, req, 'staff.updated', 'User', u.id, { from: { role: u.staffRole, isActive: u.isActive }, change: body });
    });
    res.json({ ok: true });
  });

  /**
   * How a person takes jobs as owner: which services, how many open jobs at
   * most, whether new jobs come to them automatically, leave and cover, and
   * the phone number customers see. `enabled: false` removes the profile, so
   * the person only gets jobs by hand.
   */
  r.put('/staff-users/:id/engineer-profile', async (req, res) => {
    requireStaff(req, 'users:manage');
    if (!uuid.safeParse(req.params.id).success) throw notFound('Staff member');
    const body = z
      .discriminatedUnion('enabled', [
        z.object({ enabled: z.literal(false) }),
        z.object({
          enabled: z.literal(true),
          title: z.string().trim().min(2).max(60),
          services: z.array(z.string().max(60)).max(40),
          maxOpenJobs: z.number().int().min(1).max(200),
          autoAssign: z.boolean(),
          awayFrom: z.coerce.date().nullable(),
          awayUntil: z.coerce.date().nullable(),
          coverUserId: uuid.nullable(),
          customerPhone: z.string().trim().max(40).nullable(),
        }),
      ])
      .parse(req.body);
    const u = await ctx.db.user.findFirst({ where: { id: req.params.id, kind: 'STAFF' } });
    if (!u) throw notFound('Staff member');
    if (!body.enabled) {
      await ctx.db.engineerProfile.deleteMany({ where: { userId: u.id } });
      await audit(ctx.db, req, 'staff.engineer_profile_removed', 'User', u.id);
      res.json({ ok: true });
      return;
    }
    const { enabled: _enabled, ...data } = body;
    if (data.awayFrom && data.awayUntil && data.awayUntil <= data.awayFrom)
      throw badRequest('The return date must be after the start date.');
    if (data.coverUserId) {
      if (data.coverUserId === u.id) throw badRequest('Choose a colleague to cover.');
      const cover = await ctx.db.user.findFirst({ where: { id: data.coverUserId, kind: 'STAFF', isActive: true } });
      if (!cover) throw badRequest('The cover person must be an active member of staff.');
    }
    const known = new Set((await ctx.db.service.findMany({ select: { slug: true } })).map((s) => s.slug));
    const unknown = data.services.filter((s) => !known.has(s));
    if (unknown.length) throw badRequest(`Unknown service: ${unknown.join(', ')}`);
    await ctx.db.engineerProfile.upsert({ where: { userId: u.id }, create: { userId: u.id, ...data }, update: data });
    await audit(ctx.db, req, 'staff.engineer_profile_updated', 'User', u.id, data);
    res.json({ ok: true });
  });

  r.post('/staff-users/:id/setup-link', async (req, res) => {
    requireStaff(req, 'users:manage');
    if (!uuid.safeParse(req.params.id).success) throw notFound('Staff member');
    const u = await ctx.db.user.findFirst({ where: { id: req.params.id, kind: 'STAFF', isActive: true } });
    if (!u) throw notFound('Staff member');
    if (u.passwordHash) throw conflict('This person has already chosen a password. They can use "Forgot password" on the sign-in page.');
    await ctx.db.$transaction(async (tx) => {
      await sendSetupLink(tx, u, u.staffRole ? ROLE_LABEL[u.staffRole] : 'Staff');
      await audit(tx, req, 'staff.setup_link_sent', 'User', u.id);
    });
    res.json({ ok: true });
  });

  r.post('/staff-users/:id/reset-mfa', async (req, res) => {
    const me = requireStaff(req, 'users:manage');
    if (!uuid.safeParse(req.params.id).success) throw notFound('Staff member');
    const u = await ctx.db.user.findFirst({ where: { id: req.params.id, kind: 'STAFF' } });
    if (!u) throw notFound('Staff member');
    if (u.id === me.userId) throw badRequest('Use your own security page to change your two-step sign-in.');
    await resetMfaFor(ctx, req, u.id);
    res.json({ ok: true });
  });

  r.get('/settings/security', async (req, res) => {
    requireStaff(req, 'audit:read');
    res.json({ settings: await loadSecurity(ctx.db) });
  });

  r.put('/settings/security', async (req, res) => {
    const me = requireStaff(req, 'users:manage');
    const value = securitySettingsSchema.parse({ ...DEFAULT_SECURITY, ...req.body });
    await ctx.db.setting.upsert({
      where: { key: 'security' },
      create: { key: 'security', value, updatedById: me.userId },
      update: { value, updatedById: me.userId },
    });
    await audit(ctx.db, req, 'settings.security_updated', 'Setting', 'security', value);
    res.json({ ok: true });
  });

  return r;
}
