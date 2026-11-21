import { hash, verify } from '@node-rs/argon2';
import type { Request, Response } from 'express';
import type { Audience } from '@cadlete/shared';
import type { RegisterInput } from '@cadlete/shared/schemas';
import type { AppContext } from '../context';
import type { Tx } from '../db';
import { appUrl } from '../config';
import { newToken, hashToken } from './tokens';
import { SESSION_AUDIENCE, SESSION_MS, cookieOptions, guestCookieName, mayUse, sessionCookieName } from './actor';
import { AppError, badRequest } from '../http/errors';
import { enqueue } from '../jobs/queue';
import { audit } from '../audit';
import { afterPassword } from './mfa';

const MAX_FAILED_LOGINS = 8;
const LOCKOUT_MS = 15 * 60_000;
// Computed once; verifying against it when the email is unknown keeps login
// timing similar for existing and non-existing accounts.
let dummyHash: Promise<string> | null = null;

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export async function hashPassword(password: string): Promise<string> {
  return hash(password); // argon2id, library defaults (OWASP-aligned memory/time cost)
}

export async function startSession(ctx: AppContext, req: Request, res: Response, userId: string, audience: Audience) {
  const token = newToken();
  const ttl = SESSION_MS[audience];
  await ctx.db.session.create({
    data: {
      id: hashToken(token, ctx.config.SESSION_SECRET),
      userId,
      audience: SESSION_AUDIENCE[audience],
      expiresAt: new Date(Date.now() + ttl),
      ip: req.ip ?? null,
      userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
    },
  });
  res.cookie(sessionCookieName(ctx.config, audience), token, cookieOptions(ctx.config, ttl));
}

/** Moves everything created in the browser's guest workspace into the
 * account's company, then retires the guest token. */
export async function claimGuestWorkspace(tx: Tx, guestId: string, userId: string, companyId: string) {
  await tx.fileAsset.updateMany({ where: { guestId }, data: { guestId: null, companyId, uploadedById: userId } });
  await tx.quoteRequest.updateMany({ where: { guestId }, data: { guestId: null, companyId, createdById: userId } });
  await tx.quote.updateMany({ where: { guestId }, data: { guestId: null, companyId } });
  await tx.guest.update({ where: { id: guestId }, data: { claimedByUserId: userId, claimedAt: new Date() } });
}

export async function issueEmailToken(
  ctx: AppContext,
  tx: Tx,
  userId: string,
  purpose: 'EMAIL_VERIFY' | 'PASSWORD_RESET' | 'ACCOUNT_SETUP',
) {
  const token = newToken();
  const ttl = purpose === 'EMAIL_VERIFY' ? 48 * 60 * 60_000 : purpose === 'ACCOUNT_SETUP' ? 72 * 60 * 60_000 : 60 * 60_000;
  await tx.userToken.create({
    data: { userId, purpose, tokenHash: hashToken(token, ctx.config.SESSION_SECRET), expiresAt: new Date(Date.now() + ttl) },
  });
  return token;
}

/** Customer sign-up. Only the client app offers this. */
export async function register(ctx: AppContext, req: Request, res: Response, input: RegisterInput) {
  const name = (input.name ?? `${input.firstName ?? ''} ${input.lastName ?? ''}`).trim();
  const email = normalizeEmail(input.email);
  const existing = await ctx.db.user.findUnique({ where: { email } });
  if (existing) throw new AppError(409, 'email_taken', 'An account with this email already exists. Please sign in.');

  const passwordHash = await hashPassword(input.password);
  const user = await ctx.db.$transaction(async (tx) => {
    const company = await tx.company.create({
      data: {
        name: input.companyName?.trim() || `${name} (personal)`,
        isPersonal: !input.companyName?.trim(),
        country: input.country ?? null,
        postalCode: input.postalCode?.trim() || null,
      },
    });
    const user = await tx.user.create({
      data: {
        email,
        title: input.title ?? null,
        name,
        phone: input.phone ?? null,
        passwordHash,
        kind: 'CUSTOMER',
        // Creating an account is the act of accepting the privacy policy shown on the form.
        termsAcceptedAt: new Date(),
        lastLoginAt: new Date(),
        memberships: { create: { companyId: company.id, role: 'OWNER' } },
      },
    });
    const token = await issueEmailToken(ctx, tx, user.id, 'EMAIL_VERIFY');
    await enqueue(tx, 'email.send', {
      template: 'verify-email',
      to: email,
      data: { name: user.name, link: appUrl(ctx.config, 'client', `/verify-email/?token=${token}`) },
    });
    if (req.guestId) await claimGuestWorkspace(tx, req.guestId, user.id, company.id);
    await tx.lead.updateMany({ where: { email }, data: { userId: user.id, companyId: company.id } });
    await audit(tx, req, 'user.registered', 'User', user.id);
    return user;
  });
  if (req.guestId) res.clearCookie(guestCookieName(ctx.config), cookieOptions(ctx.config, 0));
  await startSession(ctx, req, res, user.id, 'client');
  return user;
}

/**
 * Sign-in for one app. An account that exists but does not belong in this app
 * (a customer at the staff sign-in, a sales login at the admin sign-in) gets
 * exactly the same answer as an unknown email, and its lockout counter is not
 * touched, so one app cannot be used to probe or lock accounts of another.
 */
export async function login(ctx: AppContext, req: Request, res: Response, input: { email: string; password: string }, audience: Audience) {
  const email = normalizeEmail(input.email);
  const user = await ctx.db.user.findUnique({
    where: { email },
    include: { memberships: { orderBy: { createdAt: 'asc' } } },
  });
  const invalid = new AppError(401, 'invalid_credentials', 'Email or password is incorrect.');

  if (!user || !user.passwordHash || !user.isActive || !mayUse(audience, user)) {
    dummyHash ??= hashPassword('dummy-password-for-timing');
    await verify(await dummyHash, input.password).catch(() => false);
    throw invalid;
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new AppError(429, 'account_locked', 'Too many failed attempts. Please try again in 15 minutes or reset your password.');
  }
  const ok = await verify(user.passwordHash, input.password).catch(() => false);
  if (!ok) {
    const failed = user.failedLoginCount + 1;
    await ctx.db.user.update({
      where: { id: user.id },
      data: {
        failedLoginCount: failed >= MAX_FAILED_LOGINS ? 0 : failed,
        lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCKOUT_MS) : null,
      },
    });
    await audit(ctx.db, req, 'auth.login_failed', 'User', user.id, { audience });
    throw invalid;
  }

  // Staff with two-step sign-in get a challenge here, not a session.
  const pending = await afterPassword(ctx, req, user, audience);
  if (pending) return pending;

  const claimGuest = audience === 'client' && !!req.guestId;
  await ctx.db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
    const companyId = user.memberships[0]?.companyId;
    if (claimGuest && req.guestId && companyId) await claimGuestWorkspace(tx, req.guestId, user.id, companyId);
    await audit(tx, req, 'auth.login', 'User', user.id, { audience });
  });
  if (claimGuest) res.clearCookie(guestCookieName(ctx.config), cookieOptions(ctx.config, 0));
  await startSession(ctx, req, res, user.id, audience);
  return { ok: true } as const;
}

export async function logout(ctx: AppContext, req: Request, res: Response) {
  if (req.actor.kind === 'user') {
    await ctx.db.session.update({ where: { id: req.actor.sessionId }, data: { revokedAt: new Date() } });
    await audit(ctx.db, req, 'auth.logout', 'User', req.actor.userId, { audience: req.audience });
  }
  res.clearCookie(sessionCookieName(ctx.config, req.audience), cookieOptions(ctx.config, 0));
}

async function consumeToken(
  ctx: AppContext,
  token: string,
  purpose: 'EMAIL_VERIFY' | 'PASSWORD_RESET' | ('PASSWORD_RESET' | 'ACCOUNT_SETUP')[],
) {
  const row = await ctx.db.userToken.findUnique({
    where: { tokenHash: hashToken(token, ctx.config.SESSION_SECRET) },
    include: { user: true },
  });
  const allowed: string[] = Array.isArray(purpose) ? purpose : [purpose];
  if (!row || !allowed.includes(row.purpose) || row.usedAt || row.expiresAt < new Date()) {
    throw badRequest('This link is invalid or has expired. Please request a new one.');
  }
  return row;
}

export async function verifyEmail(ctx: AppContext, req: Request, token: string) {
  const row = await consumeToken(ctx, token, 'EMAIL_VERIFY');
  await ctx.db.$transaction(async (tx) => {
    await tx.userToken.update({ where: { id: row.id }, data: { usedAt: new Date() } });
    await tx.user.update({ where: { id: row.userId }, data: { emailVerifiedAt: row.user.emailVerifiedAt ?? new Date() } });
    await audit(tx, req, 'user.email_verified', 'User', row.userId);
  });
}

export async function resendVerification(ctx: AppContext, userId: string) {
  const user = await ctx.db.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.emailVerifiedAt) return;
  await ctx.db.$transaction(async (tx) => {
    const token = await issueEmailToken(ctx, tx, user.id, 'EMAIL_VERIFY');
    await enqueue(tx, 'email.send', {
      template: 'verify-email',
      to: user.email,
      data: { name: user.name, link: appUrl(ctx.config, 'client', `/verify-email/?token=${token}`) },
    });
  });
}

/** Always succeeds from the caller's point of view, so it cannot be used to
 * discover which emails have accounts. The link opens the app it was asked from. */
export async function requestPasswordReset(ctx: AppContext, req: Request, emailInput: string, audience: Audience) {
  const user = await ctx.db.user.findUnique({ where: { email: normalizeEmail(emailInput) } });
  if (!user || !user.isActive || !mayUse(audience, user)) return;
  await ctx.db.$transaction(async (tx) => {
    const token = await issueEmailToken(ctx, tx, user.id, 'PASSWORD_RESET');
    await enqueue(tx, 'email.send', {
      template: 'password-reset',
      to: user.email,
      data: { name: user.name, link: appUrl(ctx.config, audience, `/reset-password/?token=${token}`) },
    });
    await audit(tx, req, 'auth.password_reset_requested', 'User', user.id, { audience });
  });
}

export async function confirmPasswordReset(ctx: AppContext, req: Request, token: string, password: string, audience: Audience) {
  // The same form sets the first password of a staff account created by an administrator.
  const row = await consumeToken(ctx, token, ['PASSWORD_RESET', 'ACCOUNT_SETUP']);
  if (!mayUse(audience, row.user)) throw badRequest('This link is invalid or has expired. Please request a new one.');
  const passwordHash = await hashPassword(password);
  await ctx.db.$transaction(async (tx) => {
    await tx.userToken.update({ where: { id: row.id }, data: { usedAt: new Date() } });
    await tx.user.update({
      where: { id: row.userId },
      data: { passwordHash, failedLoginCount: 0, lockedUntil: null, emailVerifiedAt: row.user.emailVerifiedAt ?? new Date() },
    });
    // A reset signs the account out everywhere, in every app.
    await tx.session.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    await audit(tx, req, 'auth.password_reset', 'User', row.userId, { audience });
  });
}
