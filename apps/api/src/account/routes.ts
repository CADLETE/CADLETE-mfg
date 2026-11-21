import { Router, type RequestHandler } from 'express';
import { verify } from '@node-rs/argon2';
import { z } from 'zod';
import { addressSchema, changePasswordSchema, companySchema, profileSchema } from '@cadlete/shared/schemas';
import type { AppContext } from '../context';
import { requireUser, type UserActor } from '../auth/actor';
import { hashPassword } from '../auth/service';
import { AppError, badRequest, forbidden, notFound } from '../http/errors';
import { audit } from '../audit';

const uuid = z.string().uuid();

/**
 * /api/v1/account: the signed-in customer's own profile, company and
 * addresses. Nothing here takes a user or company id from the request: the
 * target is always the caller's own.
 */
export function accountRoutes(ctx: AppContext, authLimiter: RequestHandler) {
  const r = Router();
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  async function membership(me: UserActor) {
    if (!me.primaryCompanyId) throw badRequest('Your account is not linked to a company yet.');
    const m = await ctx.db.companyMembership.findUniqueOrThrow({
      where: { userId_companyId: { userId: me.userId, companyId: me.primaryCompanyId } },
      include: { company: true },
    });
    return m;
  }

  /** Company details and addresses are changed by its owner or admins. */
  async function managedCompany(me: UserActor) {
    const m = await membership(me);
    if (m.role !== 'OWNER' && m.role !== 'ADMIN') throw forbidden('Only a company owner or admin can change this.');
    return m.company;
  }

  r.get('/', async (req, res) => {
    const me = requireUser(req);
    const [user, m] = await Promise.all([ctx.db.user.findUniqueOrThrow({ where: { id: me.userId } }), membership(me)]);
    const addresses = await ctx.db.address.findMany({
      where: { companyId: m.companyId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    res.json({
      user: {
        id: user.id,
        title: user.title,
        name: user.name,
        email: user.email,
        phone: user.phone,
        emailVerified: !!user.emailVerifiedAt,
        memberSince: user.createdAt,
      },
      company: {
        id: m.company.id,
        name: m.company.name,
        isPersonal: m.company.isPersonal,
        country: m.company.country,
        postalCode: m.company.postalCode,
        taxId: m.company.taxId,
        website: m.company.website,
      },
      role: m.role,
      canManageCompany: m.role === 'OWNER' || m.role === 'ADMIN',
      addresses,
    });
  });

  r.patch('/profile', async (req, res) => {
    const me = requireUser(req);
    const body = profileSchema.parse(req.body);
    await ctx.db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: me.userId }, data: { title: body.title ?? null, name: body.name, phone: body.phone ?? null } });
      await audit(tx, req, 'account.profile_updated', 'User', me.userId);
    });
    res.json({ ok: true });
  });

  r.patch('/company', async (req, res) => {
    const me = requireUser(req);
    const company = await managedCompany(me);
    const body = companySchema.parse(req.body);
    await ctx.db.$transaction(async (tx) => {
      await tx.company.update({
        where: { id: company.id },
        data: {
          name: body.name,
          // Naming the company turns a personal workspace into a company account.
          isPersonal: false,
          country: body.country ?? null,
          postalCode: body.postalCode ?? null,
          taxId: body.taxId ?? null,
          website: body.website ?? null,
        },
      });
      await audit(tx, req, 'account.company_updated', 'Company', company.id);
    });
    res.json({ ok: true });
  });

  r.post('/password', authLimiter, async (req, res) => {
    const me = requireUser(req);
    const body = changePasswordSchema.parse(req.body);
    const user = await ctx.db.user.findUniqueOrThrow({ where: { id: me.userId } });
    const ok = user.passwordHash ? await verify(user.passwordHash, body.currentPassword).catch(() => false) : false;
    if (!ok) {
      await audit(ctx.db, req, 'account.password_change_failed', 'User', me.userId);
      throw new AppError(400, 'validation_failed', 'Your current password is not correct.', [
        { path: 'currentPassword', message: 'This is not your current password.' },
      ]);
    }
    const passwordHash = await hashPassword(body.newPassword);
    await ctx.db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: me.userId }, data: { passwordHash, failedLoginCount: 0, lockedUntil: null } });
      // Every other session ends, in every app. This one stays signed in.
      await tx.session.updateMany({
        where: { userId: me.userId, revokedAt: null, NOT: { id: me.sessionId } },
        data: { revokedAt: new Date() },
      });
      await audit(tx, req, 'account.password_changed', 'User', me.userId);
    });
    res.json({ ok: true });
  });

  // ------------------------------------------------------------ addresses

  r.post('/addresses', async (req, res) => {
    const me = requireUser(req);
    const company = await managedCompany(me);
    const body = addressSchema.parse(req.body);
    const address = await ctx.db.$transaction(async (tx) => {
      const count = await tx.address.count({ where: { companyId: company.id } });
      // The first address is the default; a new default replaces the old one.
      const isDefault = body.isDefault || count === 0;
      if (isDefault) await tx.address.updateMany({ where: { companyId: company.id }, data: { isDefault: false } });
      const a = await tx.address.create({
        data: {
          companyId: company.id,
          label: body.label ?? null,
          line1: body.line1,
          line2: body.line2 ?? null,
          city: body.city,
          region: body.region ?? null,
          postalCode: body.postalCode ?? null,
          country: body.country,
          isDefault,
        },
      });
      await audit(tx, req, 'account.address_added', 'Address', a.id);
      return a;
    });
    res.status(201).json({ address });
  });

  async function ownedAddress(me: UserActor, id: string) {
    const company = await managedCompany(me);
    const a = uuid.safeParse(id).success ? await ctx.db.address.findFirst({ where: { id, companyId: company.id } }) : null;
    if (!a) throw notFound('Address');
    return a;
  }

  r.patch('/addresses/:id', async (req, res) => {
    const me = requireUser(req);
    const existing = await ownedAddress(me, String(req.params.id));
    const body = addressSchema.parse(req.body);
    const address = await ctx.db.$transaction(async (tx) => {
      const isDefault = body.isDefault || existing.isDefault;
      if (body.isDefault) await tx.address.updateMany({ where: { companyId: existing.companyId }, data: { isDefault: false } });
      const a = await tx.address.update({
        where: { id: existing.id },
        data: {
          label: body.label ?? null,
          line1: body.line1,
          line2: body.line2 ?? null,
          city: body.city,
          region: body.region ?? null,
          postalCode: body.postalCode ?? null,
          country: body.country,
          isDefault,
        },
      });
      await audit(tx, req, 'account.address_updated', 'Address', a.id);
      return a;
    });
    res.json({ address });
  });

  r.delete('/addresses/:id', async (req, res) => {
    const me = requireUser(req);
    const existing = await ownedAddress(me, String(req.params.id));
    await ctx.db.$transaction(async (tx) => {
      await tx.address.delete({ where: { id: existing.id } });
      if (existing.isDefault) {
        const next = await tx.address.findFirst({ where: { companyId: existing.companyId }, orderBy: { createdAt: 'asc' } });
        if (next) await tx.address.update({ where: { id: next.id }, data: { isDefault: true } });
      }
      await audit(tx, req, 'account.address_removed', 'Address', existing.id);
    });
    res.json({ ok: true });
  });

  return r;
}
