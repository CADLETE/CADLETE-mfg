import { z } from 'zod';
import { verify } from '@node-rs/argon2';
import type { Request, Response } from 'express';
import type { Audience } from '@cadlete/shared';
import type { AppContext } from '../context';
import type { Db, Tx } from '../db';
import type { User } from '../generated/prisma/client';
import { AppError, badRequest, conflict } from '../http/errors';
import { audit } from '../audit';
import { hashToken, newToken } from './tokens';
import { requireUser } from './actor';
import { startSession } from './service';
import { hashRecoveryCode, newRecoveryCodes, newTotpSecret, openSecret, otpauthUrl, sealSecret, verifyTotp } from './totp';

/**
 * Two-step sign-in for the staff and admin consoles. After a correct
 * password, a staff member with two-step sign-in turned on gets a short-lived
 * challenge instead of a session, and only a correct code from their
 * authenticator app (or one recovery code) turns it into a session.
 *
 * When the "security" setting requires it, a staff member who has not set it
 * up yet is walked through setting it up at that same moment.
 */

const CHALLENGE_MS = 10 * 60_000;
const MAX_CODE_FAILURES = 5;

export const securitySettingsSchema = z.object({ requireStaffMfa: z.boolean() });
export type SecuritySettings = z.infer<typeof securitySettingsSchema>;
export const DEFAULT_SECURITY: SecuritySettings = { requireStaffMfa: false };

export async function loadSecurity(db: Db | Tx): Promise<SecuritySettings> {
  const row = await db.setting.findUnique({ where: { key: 'security' } });
  return { ...DEFAULT_SECURITY, ...((row?.value as Partial<SecuritySettings>) ?? {}) };
}

export const mfaLoginBody = z.object({
  challenge: z.string().min(20).max(200),
  code: z.string().trim().min(6).max(20),
});
export const codeBody = z.object({ code: z.string().trim().min(6).max(20) });
export const disableBody = z.object({ password: z.string().min(1).max(200) });

export type LoginOutcome =
  | { ok: true }
  | { ok: false; mfa: 'code'; challenge: string }
  | { ok: false; mfa: 'setup'; challenge: string; secret: string; otpauthUrl: string };

/**
 * Called after the password checked out, for console audiences only. Either
 * the session can start now, or a challenge is handed back.
 */
export async function afterPassword(ctx: AppContext, req: Request, user: User, audience: Audience): Promise<LoginOutcome | null> {
  if (audience === 'client') return null;
  const security = await loadSecurity(ctx.db);
  if (!user.totpEnabledAt && !security.requireStaffMfa) return null;

  const challenge = newToken();
  let setup: { secret: string } | null = null;
  await ctx.db.$transaction(async (tx) => {
    // Only the newest challenge counts.
    await tx.userToken.updateMany({ where: { userId: user.id, purpose: 'MFA_CHALLENGE', usedAt: null }, data: { usedAt: new Date() } });
    await tx.userToken.create({
      data: {
        userId: user.id,
        purpose: 'MFA_CHALLENGE',
        tokenHash: hashToken(challenge, ctx.config.SESSION_SECRET),
        expiresAt: new Date(Date.now() + CHALLENGE_MS),
      },
    });
    if (!user.totpEnabledAt) {
      setup = { secret: newTotpSecret() };
      await tx.user.update({ where: { id: user.id }, data: { totpPendingSecret: sealSecret(setup.secret, ctx.config.SESSION_SECRET) } });
    }
    await audit(tx, req, 'auth.mfa_challenged', 'User', user.id, { audience, setup: !!setup });
  });
  const pending = setup as { secret: string } | null;
  return pending
    ? { ok: false, mfa: 'setup', challenge, secret: pending.secret, otpauthUrl: otpauthUrl(pending.secret, user.email) }
    : { ok: false, mfa: 'code', challenge };
}

/** Checks a six-digit code or a recovery code. Returns what to store when it matched. */
function checkCode(ctx: AppContext, user: User, code: string, sealed: string) {
  const step = verifyTotp(openSecret(sealed, ctx.config.SESSION_SECRET), code, user.totpLastStep);
  if (step !== null) return { totpLastStep: step } as const;
  const hashed = hashRecoveryCode(code, ctx.config.SESSION_SECRET);
  if (user.totpEnabledAt && user.mfaRecoveryHashes.includes(hashed)) {
    return { mfaRecoveryHashes: user.mfaRecoveryHashes.filter((h) => h !== hashed), usedRecovery: true } as const;
  }
  return null;
}

async function codeFailed(ctx: AppContext, req: Request, user: User) {
  const failed = user.failedLoginCount + 1;
  await ctx.db.user.update({
    where: { id: user.id },
    data: {
      failedLoginCount: failed >= MAX_CODE_FAILURES ? 0 : failed,
      lockedUntil: failed >= MAX_CODE_FAILURES ? new Date(Date.now() + 15 * 60_000) : null,
    },
  });
  await audit(ctx.db, req, 'auth.mfa_failed', 'User', user.id);
}

/** Second step of a console sign-in. Returns recovery codes when the sign-in also finished setting up. */
export async function completeMfaLogin(
  ctx: AppContext,
  req: Request,
  res: Response,
  body: z.infer<typeof mfaLoginBody>,
  audience: Audience,
) {
  const row = await ctx.db.userToken.findUnique({
    where: { tokenHash: hashToken(body.challenge, ctx.config.SESSION_SECRET) },
    include: { user: true },
  });
  const expired = new AppError(401, 'mfa_expired', 'This sign-in has expired. Please enter your password again.');
  if (!row || row.purpose !== 'MFA_CHALLENGE' || row.usedAt || row.expiresAt < new Date()) throw expired;
  const user = row.user;
  if (!user.isActive || user.kind !== 'STAFF') throw expired;
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new AppError(429, 'account_locked', 'Too many failed attempts. Please try again in 15 minutes.');
  }

  const settingUp = !user.totpEnabledAt;
  const sealed = settingUp ? user.totpPendingSecret : user.totpSecret;
  if (!sealed) throw expired;
  const match = checkCode(ctx, user, body.code, sealed);
  if (!match) {
    await codeFailed(ctx, req, user);
    throw new AppError(401, 'mfa_invalid', 'That code is not right. Check the time on your phone and try the newest code.');
  }
  const recoveryCodes = settingUp ? newRecoveryCodes() : null;
  await ctx.db.$transaction(async (tx) => {
    await tx.userToken.update({ where: { id: row.id }, data: { usedAt: new Date() } });
    await tx.user.update({
      where: { id: user.id },
      data: {
        failedLoginCount: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
        ...('totpLastStep' in match ? { totpLastStep: match.totpLastStep } : {}),
        ...('mfaRecoveryHashes' in match ? { mfaRecoveryHashes: match.mfaRecoveryHashes } : {}),
        ...(settingUp
          ? {
              totpSecret: sealed,
              totpPendingSecret: null,
              totpEnabledAt: new Date(),
              mfaRecoveryHashes: recoveryCodes!.map((c) => hashRecoveryCode(c, ctx.config.SESSION_SECRET)),
            }
          : {}),
      },
    });
    await audit(tx, req, settingUp ? 'auth.mfa_enabled' : 'auth.login', 'User', user.id, {
      audience,
      mfa: true,
      ...('usedRecovery' in match ? { recoveryCode: true } : {}),
    });
  });
  await startSession(ctx, req, res, user.id, audience);
  return { recoveryCodes };
}

// ---------------------------------------------------------------- signed in

export async function mfaStatus(ctx: AppContext, req: Request) {
  const me = requireUser(req);
  const [user, security] = await Promise.all([ctx.db.user.findUniqueOrThrow({ where: { id: me.userId } }), loadSecurity(ctx.db)]);
  return {
    enabled: !!user.totpEnabledAt,
    enabledAt: user.totpEnabledAt,
    recoveryCodesLeft: user.mfaRecoveryHashes.length,
    required: security.requireStaffMfa,
  };
}

export async function beginSetup(ctx: AppContext, req: Request) {
  const me = requireUser(req);
  const user = await ctx.db.user.findUniqueOrThrow({ where: { id: me.userId } });
  if (user.totpEnabledAt) throw conflict('Two-step sign-in is already on. Turn it off first to move it to another phone.');
  const secret = newTotpSecret();
  await ctx.db.user.update({ where: { id: user.id }, data: { totpPendingSecret: sealSecret(secret, ctx.config.SESSION_SECRET) } });
  return { secret, otpauthUrl: otpauthUrl(secret, user.email) };
}

export async function confirmSetup(ctx: AppContext, req: Request, code: string) {
  const me = requireUser(req);
  const user = await ctx.db.user.findUniqueOrThrow({ where: { id: me.userId } });
  if (user.totpEnabledAt) throw conflict('Two-step sign-in is already on.');
  if (!user.totpPendingSecret) throw badRequest('Start the setup again.');
  const step = verifyTotp(openSecret(user.totpPendingSecret, ctx.config.SESSION_SECRET), code, null);
  if (step === null)
    throw new AppError(400, 'mfa_invalid', 'That code is not right. Check the time on your phone and try the newest code.');
  const recoveryCodes = newRecoveryCodes();
  await ctx.db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: {
        totpSecret: user.totpPendingSecret,
        totpPendingSecret: null,
        totpEnabledAt: new Date(),
        totpLastStep: step,
        mfaRecoveryHashes: recoveryCodes.map((c) => hashRecoveryCode(c, ctx.config.SESSION_SECRET)),
      },
    });
    await audit(tx, req, 'auth.mfa_enabled', 'User', user.id);
  });
  return { recoveryCodes };
}

export async function disableMfa(ctx: AppContext, req: Request, password: string) {
  const me = requireUser(req);
  const [user, security] = await Promise.all([ctx.db.user.findUniqueOrThrow({ where: { id: me.userId } }), loadSecurity(ctx.db)]);
  if (security.requireStaffMfa) throw conflict('Two-step sign-in is required for every staff account, so it cannot be turned off.');
  const ok = user.passwordHash ? await verify(user.passwordHash, password).catch(() => false) : false;
  if (!ok)
    throw new AppError(400, 'validation_failed', 'Your password is not correct.', [
      { path: 'password', message: 'This is not your password.' },
    ]);
  await ctx.db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { totpSecret: null, totpPendingSecret: null, totpEnabledAt: null, totpLastStep: null, mfaRecoveryHashes: [] },
    });
    await audit(tx, req, 'auth.mfa_disabled', 'User', user.id);
  });
}

/** An administrator clears a colleague's two-step sign-in (lost phone). Their sessions end. */
export async function resetMfaFor(ctx: AppContext, req: Request, userId: string) {
  await ctx.db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { totpSecret: null, totpPendingSecret: null, totpEnabledAt: null, totpLastStep: null, mfaRecoveryHashes: [] },
    });
    await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    await audit(tx, req, 'staff.mfa_reset', 'User', userId);
  });
}
