import { z } from 'zod';
import type { Request, Response } from 'express';
import { emailSchema, passwordSchema, phoneSchema, titleSchema } from '@cadlete/shared/schemas';
import type { AppContext } from '../context';
import { appUrl } from '../config';
import type { CompanyRole } from '../generated/prisma/enums';
import type { UserActor } from '../auth/actor';
import { requireUser } from '../auth/actor';
import { hashToken, newToken } from '../auth/tokens';
import { hashPassword, normalizeEmail, startSession } from '../auth/service';
import { AppError, badRequest, conflict, forbidden, notFound } from '../http/errors';
import { audit } from '../audit';
import { enqueue } from '../jobs/queue';

/**
 * Team accounts. A company account can hold several people, each with a role:
 *
 *   OWNER   everything, including the team and changing other owners
 *   ADMIN   everything except making or changing owners
 *   BUYER   places orders and pays; sees every job
 *   MEMBER  starts and follows jobs, answers engineers, approves samples;
 *           asks a buyer to place the order
 *
 * Everyone on a company account sees the company's jobs, projects, parts and
 * billing. A colleague joins through an emailed invitation, which creates
 * their account; the link itself proves the email address.
 */

const INVITE_DAYS = 14;
export const ROLES = ['OWNER', 'ADMIN', 'BUYER', 'MEMBER'] as const satisfies readonly CompanyRole[];

/** Roles that may place orders (confirm a quotation). */
export const ORDER_ROLES: readonly CompanyRole[] = ['OWNER', 'ADMIN', 'BUYER'];
/** Roles that may manage the team, the company details and the address book. */
export const MANAGE_ROLES: readonly CompanyRole[] = ['OWNER', 'ADMIN'];

const uuid = z.string().uuid();

export const inviteBody = z.object({
  email: emailSchema,
  name: z.string().trim().max(120).optional(),
  role: z.enum(ROLES).default('MEMBER'),
});
export const roleBody = z.object({ role: z.enum(ROLES) });

export const acceptBody = z.object({
  token: z.string().min(20).max(200),
  title: titleSchema.optional(),
  firstName: z.string().trim().min(1, 'Please enter your first name.').max(60),
  lastName: z.string().trim().min(1, 'Please enter your last name.').max(60),
  password: passwordSchema,
  phone: phoneSchema.optional(),
});

/** The caller's role on their company account (their first membership). */
export async function myMembership(ctx: AppContext, me: UserActor) {
  if (!me.primaryCompanyId) throw badRequest('Your account is not linked to a company yet.');
  return ctx.db.companyMembership.findUniqueOrThrow({
    where: { userId_companyId: { userId: me.userId, companyId: me.primaryCompanyId } },
    include: { company: true },
  });
}

/** Throws unless the caller's role on the company that owns `companyId` allows placing orders. */
export async function assertMayOrder(ctx: AppContext, me: UserActor, companyId: string) {
  const m = await ctx.db.companyMembership.findUnique({ where: { userId_companyId: { userId: me.userId, companyId } } });
  if (!m || !ORDER_ROLES.includes(m.role)) {
    throw new AppError(
      403,
      'role_cannot_order',
      'Your role on this company account does not place orders. Ask a buyer on your team to confirm it.',
    );
  }
}

async function managing(ctx: AppContext, me: UserActor) {
  const m = await myMembership(ctx, me);
  if (!MANAGE_ROLES.includes(m.role)) throw forbidden('Only an owner or admin of your company account can change the team.');
  return m;
}

export async function teamOverview(ctx: AppContext, req: Request) {
  const me = requireUser(req);
  const m = await myMembership(ctx, me);
  const [members, invitations] = await Promise.all([
    ctx.db.companyMembership.findMany({
      where: { companyId: m.companyId },
      include: { user: { select: { id: true, name: true, email: true, title: true, lastLoginAt: true, isActive: true } } },
      orderBy: { createdAt: 'asc' },
    }),
    ctx.db.invitation.findMany({
      where: { companyId: m.companyId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    }),
  ]);
  const inviterIds = [...new Set(invitations.map((i) => i.invitedById))];
  const inviters = inviterIds.length
    ? await ctx.db.user.findMany({ where: { id: { in: inviterIds } }, select: { id: true, name: true } })
    : [];
  return {
    company: { id: m.company.id, name: m.company.name, isPersonal: m.company.isPersonal },
    myRole: m.role,
    canManage: MANAGE_ROLES.includes(m.role),
    members: members.map((x) => ({
      userId: x.user.id,
      name: x.user.name,
      email: x.user.email,
      role: x.role,
      joinedAt: x.createdAt,
      lastSignInAt: x.user.lastLoginAt,
      isYou: x.user.id === me.userId,
    })),
    invitations: invitations.map((i) => ({
      id: i.id,
      email: i.email,
      name: i.name,
      role: i.role,
      invitedBy: inviters.find((u) => u.id === i.invitedById)?.name ?? null,
      createdAt: i.createdAt,
      expiresAt: i.expiresAt,
    })),
  };
}

export async function invite(ctx: AppContext, req: Request, body: z.infer<typeof inviteBody>) {
  const me = requireUser(req);
  const m = await managing(ctx, me);
  if (m.company.isPersonal) throw badRequest('Add your company name in Settings before inviting colleagues.');
  if (body.role === 'OWNER' && m.role !== 'OWNER') throw forbidden('Only an owner can invite another owner.');
  const email = normalizeEmail(body.email);
  const existing = await ctx.db.user.findUnique({ where: { email }, include: { memberships: true } });
  if (existing?.memberships.some((x) => x.companyId === m.companyId)) throw conflict('This person is already on your team.');
  if (existing) {
    throw conflict('This email already has a CADLETE account. Ask them to write to us from it and we will move it to your company.');
  }
  const token = newToken();
  const inv = await ctx.db.$transaction(async (tx) => {
    // A new invitation to the same address replaces the earlier one.
    await tx.invitation.updateMany({
      where: { companyId: m.companyId, email, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const created = await tx.invitation.create({
      data: {
        companyId: m.companyId,
        email,
        name: body.name || null,
        role: body.role,
        tokenHash: hashToken(token, ctx.config.SESSION_SECRET),
        invitedById: me.userId,
        expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
      },
    });
    await enqueue(tx, 'email.send', {
      template: 'team-invite',
      to: email,
      data: {
        name: body.name || '',
        inviter: me.name,
        company: m.company.name,
        role: body.role,
        link: appUrl(ctx.config, 'client', `/join/?token=${token}`),
        days: INVITE_DAYS,
      },
    });
    await audit(tx, req, 'team.invited', 'Invitation', created.id, { companyId: m.companyId, role: body.role });
    return created;
  });
  return inv.id;
}

export async function revokeInvitation(ctx: AppContext, req: Request, id: string) {
  const me = requireUser(req);
  const m = await managing(ctx, me);
  if (!uuid.safeParse(id).success) throw notFound('Invitation');
  const inv = await ctx.db.invitation.findFirst({ where: { id, companyId: m.companyId, acceptedAt: null, revokedAt: null } });
  if (!inv) throw notFound('Invitation');
  await ctx.db.$transaction(async (tx) => {
    await tx.invitation.update({ where: { id: inv.id }, data: { revokedAt: new Date() } });
    await audit(tx, req, 'team.invitation_revoked', 'Invitation', inv.id);
  });
}

async function memberOf(ctx: AppContext, companyId: string, userId: string) {
  if (!uuid.safeParse(userId).success) throw notFound('Team member');
  const x = await ctx.db.companyMembership.findUnique({ where: { userId_companyId: { userId, companyId } } });
  if (!x) throw notFound('Team member');
  return x;
}

async function ownerCount(ctx: AppContext, companyId: string) {
  return ctx.db.companyMembership.count({ where: { companyId, role: 'OWNER' } });
}

export async function changeRole(ctx: AppContext, req: Request, userId: string, role: CompanyRole) {
  const me = requireUser(req);
  const m = await managing(ctx, me);
  const target = await memberOf(ctx, m.companyId, userId);
  if ((target.role === 'OWNER' || role === 'OWNER') && m.role !== 'OWNER') throw forbidden('Only an owner can make or change an owner.');
  if (target.role === 'OWNER' && role !== 'OWNER' && (await ownerCount(ctx, m.companyId)) <= 1) {
    throw conflict('A company account needs at least one owner. Make someone else an owner first.');
  }
  await ctx.db.$transaction(async (tx) => {
    await tx.companyMembership.update({ where: { id: target.id }, data: { role } });
    await audit(tx, req, 'team.role_changed', 'CompanyMembership', target.id, { from: target.role, to: role });
  });
}

/**
 * Takes a person off the company account. They keep their own login, now with
 * an empty personal workspace, and lose access to the company's work at once.
 * Anyone may leave; removing someone else needs an owner or admin.
 */
export async function removeMember(ctx: AppContext, req: Request, userId: string) {
  const me = requireUser(req);
  const self = userId === me.userId;
  const m = self ? await myMembership(ctx, me) : await managing(ctx, me);
  const target = await memberOf(ctx, m.companyId, userId);
  if (target.role === 'OWNER' && !self && m.role !== 'OWNER') throw forbidden('Only an owner can remove an owner.');
  if (target.role === 'OWNER' && (await ownerCount(ctx, m.companyId)) <= 1) {
    throw conflict('A company account needs at least one owner. Make someone else an owner first.');
  }
  await ctx.db.$transaction(async (tx) => {
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, include: { memberships: true } });
    await tx.companyMembership.delete({ where: { id: target.id } });
    if (user.memberships.length === 1) {
      const personal = await tx.company.create({ data: { name: `${user.name} (personal)`, isPersonal: true } });
      await tx.companyMembership.create({ data: { userId, companyId: personal.id, role: 'OWNER' } });
    }
    await audit(tx, req, self ? 'team.left' : 'team.member_removed', 'CompanyMembership', target.id, { companyId: m.companyId, userId });
  });
}

// ---------------------------------------------------------------- joining

async function liveInvitation(ctx: AppContext, token: string) {
  const inv = await ctx.db.invitation.findUnique({
    where: { tokenHash: hashToken(token, ctx.config.SESSION_SECRET) },
    include: { company: { select: { name: true } } },
  });
  if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date()) {
    throw badRequest('This invitation is no longer valid. Ask your colleague to send a new one.');
  }
  return inv;
}

/** What the join page shows before the person creates their account. */
export async function lookupInvitation(ctx: AppContext, token: string) {
  const inv = await liveInvitation(ctx, token);
  const inviter = await ctx.db.user.findUnique({ where: { id: inv.invitedById }, select: { name: true } });
  return {
    email: inv.email,
    name: inv.name,
    role: inv.role,
    company: inv.company.name,
    invitedBy: inviter?.name ?? null,
    expiresAt: inv.expiresAt,
  };
}

export async function acceptInvitation(ctx: AppContext, req: Request, res: Response, body: z.infer<typeof acceptBody>) {
  const inv = await liveInvitation(ctx, body.token);
  if (await ctx.db.user.findUnique({ where: { email: inv.email } })) {
    throw new AppError(409, 'email_taken', 'An account with this email already exists. Please sign in.');
  }
  const passwordHash = await hashPassword(body.password);
  const user = await ctx.db.$transaction(async (tx) => {
    const u = await tx.user.create({
      data: {
        email: inv.email,
        title: body.title ?? null,
        name: `${body.firstName} ${body.lastName}`.trim(),
        phone: body.phone ?? null,
        passwordHash,
        kind: 'CUSTOMER',
        // The invitation link was sent to this address, so it is confirmed.
        emailVerifiedAt: new Date(),
        termsAcceptedAt: new Date(),
        lastLoginAt: new Date(),
        memberships: { create: { companyId: inv.companyId, role: inv.role } },
      },
    });
    await tx.invitation.update({ where: { id: inv.id }, data: { acceptedAt: new Date(), acceptedById: u.id } });
    await audit(tx, req, 'team.joined', 'User', u.id, { companyId: inv.companyId, role: inv.role, invitationId: inv.id });
    return u;
  });
  await startSession(ctx, req, res, user.id, 'client');
  return user;
}

// ---------------------------------------------------------------- handing a quotation to a buyer

export const handoffBody = z.object({ note: z.string().trim().max(1000).optional() });

/** A member who cannot place orders asks the company's buyers to confirm a quotation. */
export async function handOff(ctx: AppContext, req: Request, quoteId: string, body: z.infer<typeof handoffBody>) {
  const me = requireUser(req);
  if (!uuid.safeParse(quoteId).success) throw notFound('Quote');
  const quote = await ctx.db.quote.findFirst({
    where: { id: quoteId, companyId: { in: me.companyIds }, status: 'SENT' },
    include: {
      quoteRequest: { select: { id: true, reference: true } },
      versions: { where: { issuedAt: { not: null } }, take: 1, orderBy: { version: 'desc' } },
    },
  });
  if (!quote || !quote.companyId) throw notFound('Quote');
  if (quote.versions[0]?.kind === 'PRELIMINARY_ESTIMATE')
    throw conflict('An estimate cannot be ordered. An engineer will send a confirmed quotation first.');
  const buyers = await ctx.db.companyMembership.findMany({
    where: { companyId: quote.companyId, role: { in: [...ORDER_ROLES] }, userId: { not: me.userId }, user: { isActive: true } },
    include: { user: { select: { email: true, name: true } } },
  });
  if (buyers.length === 0)
    throw conflict('Nobody on your team can place orders yet. An owner or admin can give someone the buyer role on the Team page.');
  await ctx.db.$transaction(async (tx) => {
    await tx.quote.update({
      where: { id: quote.id },
      data: { handoffById: me.userId, handoffByName: me.name, handoffAt: new Date(), handoffNote: body.note || null },
    });
    for (const b of buyers) {
      await enqueue(tx, 'email.send', {
        template: 'job-update',
        to: b.user.email,
        data: {
          name: b.user.name,
          reference: quote.quoteRequest?.reference ?? quote.reference,
          headline: `${me.name} asks you to confirm an order`,
          note: `${me.name} prepared quotation ${quote.reference} and asks you to confirm the order.${body.note ? `\n\n"${body.note}"` : ''}`,
          link: appUrl(ctx.config, 'client', `/request/?id=${quote.quoteRequestId}`),
        },
      });
    }
    await audit(tx, req, 'team.handoff', 'Quote', quote.id, { buyers: buyers.length });
  });
  return { notified: buyers.length };
}
