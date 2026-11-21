import { Router, type RequestHandler } from 'express';
import {
  loginSchema,
  passwordResetConfirmSchema,
  passwordResetRequestSchema,
  registerSchema,
  verifyEmailSchema,
} from '@cadlete/shared/schemas';
import type { Audience } from '@cadlete/shared';
import type { AppContext } from '../context';
import * as auth from './service';
import { requireUser } from './actor';
import { z } from 'zod';
import { permissionsFor } from './rbac';
import { beginSetup, codeBody, completeMfaLogin, confirmSetup, disableBody, disableMfa, mfaLoginBody, mfaStatus } from './mfa';
import { acceptBody, acceptInvitation, lookupInvitation } from '../team/service';

/** Sign-in, sign-out and password reset: the same for every app, but each
 * app's copy only ever creates and reads sessions of its own audience. */
function sessionRoutes(r: Router, ctx: AppContext, limiter: RequestHandler, audience: Audience) {
  r.post('/login', limiter, async (req, res) => {
    const body = loginSchema.parse(req.body);
    res.json(await auth.login(ctx, req, res, body, audience));
  });

  r.post('/logout', async (req, res) => {
    await auth.logout(ctx, req, res);
    res.json({ ok: true });
  });

  r.post('/password-reset/request', limiter, async (req, res) => {
    const { email } = passwordResetRequestSchema.parse(req.body);
    await auth.requestPasswordReset(ctx, req, email, audience);
    res.json({ ok: true });
  });

  r.post('/password-reset/confirm', limiter, async (req, res) => {
    const body = passwordResetConfirmSchema.parse(req.body);
    await auth.confirmPasswordReset(ctx, req, body.token, body.password, audience);
    res.json({ ok: true });
  });
}

/** /api/v1/auth: customers. */
export function clientAuthRoutes(ctx: AppContext, limiter: RequestHandler) {
  const r = Router();

  /** Joining a company account from an emailed invitation. */
  r.post('/invitation/lookup', limiter, async (req, res) => {
    const { token } = z.object({ token: z.string().min(20).max(200) }).parse(req.body);
    res.json({ invitation: await lookupInvitation(ctx, token) });
  });

  r.post('/invitation/accept', limiter, async (req, res) => {
    await acceptInvitation(ctx, req, res, acceptBody.parse(req.body));
    res.status(201).json({ ok: true });
  });

  r.post('/register', limiter, async (req, res) => {
    const body = registerSchema.parse(req.body);
    await auth.register(ctx, req, res, body);
    res.status(201).json({ ok: true });
  });

  sessionRoutes(r, ctx, limiter, 'client');

  r.get('/me', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const a = req.actor;
    if (a.kind !== 'user') {
      res.json({ authenticated: false, guest: a.kind === 'guest' });
      return;
    }
    const memberships = await ctx.db.companyMembership.findMany({
      where: { userId: a.userId },
      orderBy: { createdAt: 'asc' },
      include: { company: { select: { id: true, name: true, isPersonal: true, country: true } } },
    });
    const companies = memberships.map((m) => ({ ...m.company, role: m.role }));
    res.json({
      authenticated: true,
      user: { id: a.userId, name: a.name, email: a.email, emailVerified: a.emailVerified },
      companies,
    });
  });

  r.post('/verify-email', limiter, async (req, res) => {
    const { token } = verifyEmailSchema.parse(req.body);
    await auth.verifyEmail(ctx, req, token);
    res.json({ ok: true });
  });

  r.post('/resend-verification', limiter, async (req, res) => {
    const a = requireUser(req);
    await auth.resendVerification(ctx, a.userId);
    res.json({ ok: true });
  });

  return r;
}

/** /api/v1/staff/auth and /api/v1/admin/auth: CADLETE staff. No self sign-up. */
export function consoleAuthRoutes(ctx: AppContext, limiter: RequestHandler, audience: Exclude<Audience, 'client'>) {
  const r = Router();
  sessionRoutes(r, ctx, limiter, audience);

  // Two-step sign-in: the second step of signing in, and the signed-in person's own setup.
  r.post('/login/mfa', limiter, async (req, res) => {
    res.json({ ok: true, ...(await completeMfaLogin(ctx, req, res, mfaLoginBody.parse(req.body), audience)) });
  });
  r.get('/mfa', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await mfaStatus(ctx, req));
  });
  r.post('/mfa/setup', limiter, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await beginSetup(ctx, req));
  });
  r.post('/mfa/enable', limiter, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await confirmSetup(ctx, req, codeBody.parse(req.body).code));
  });
  r.post('/mfa/disable', limiter, async (req, res) => {
    await disableMfa(ctx, req, disableBody.parse(req.body).password);
    res.json({ ok: true });
  });

  r.get('/me', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const a = req.actor;
    if (a.kind !== 'user') {
      res.json({ authenticated: false });
      return;
    }
    res.json({
      authenticated: true,
      user: { id: a.userId, name: a.name, email: a.email, staffRole: a.staffRole, permissions: permissionsFor(a.staffRole) },
    });
  });

  return r;
}
