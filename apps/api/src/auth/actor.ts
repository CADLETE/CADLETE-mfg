import type { Request, RequestHandler, Response, CookieOptions } from 'express';
import { ADMIN_CONSOLE_ROLES, type Audience } from '@cadlete/shared';
import type { Db } from '../db';
import type { Config } from '../config';
import type { CompanyRole, SessionAudience, StaffRole, UserKind } from '../generated/prisma/enums';
import { hashToken, newToken } from './tokens';
import { forbidden, unauthorized } from '../http/errors';
import { roleHas, type Permission } from './rbac';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const GUEST_MS = 30 * DAY;

/** Session lifetime per audience: the more a session can do, the sooner it ends. */
export const SESSION_MS: Record<Audience, number> = { client: 30 * DAY, staff: 12 * HOUR, admin: 4 * HOUR };

/** How each audience is stored on a Session row. */
export const SESSION_AUDIENCE: Record<Audience, SessionAudience> = { client: 'CLIENT', staff: 'STAFF', admin: 'ADMIN' };

/**
 * Each audience has its own session cookie, so signing in to one app never
 * signs a browser in to another. In production the `__Host-` prefix makes the
 * browser itself refuse the cookie unless it is Secure, host-only and scoped to
 * "/", which rules out a sibling subdomain planting or overwriting it.
 */
export function sessionCookieName(config: Config, audience: Audience): string {
  return `${config.isProduction ? '__Host-' : ''}cad_${audience}_sid`;
}
export function guestCookieName(config: Config): string {
  return `${config.isProduction ? '__Host-' : ''}cad_gid`;
}

export type UserActor = {
  kind: 'user';
  sessionId: string;
  userId: string;
  email: string;
  name: string;
  userKind: UserKind;
  staffRole: StaffRole | null;
  emailVerified: boolean;
  companyIds: string[];
  primaryCompanyId: string | null;
  /** Role on the primary company account (customers only). */
  companyRole: CompanyRole | null;
};
export type GuestActor = { kind: 'guest'; guestId: string };
export type Actor = { kind: 'anonymous' } | GuestActor | UserActor;

declare module 'express-serve-static-core' {
  interface Request {
    /** Which app's slice of the API this request belongs to. */
    audience: Audience;
    actor: Actor;
    /** Guest workspace id even when signed in (pending claim), if a guest cookie exists. */
    guestId?: string;
  }
}

/** Host-only cookies: never a Domain attribute, so no other host receives them. */
export function cookieOptions(config: Config, maxAge: number): CookieOptions {
  return {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'strict',
    path: '/',
    maxAge,
  };
}

/** Who may hold a session in each app. Checked at sign-in and again on every request. */
export function mayUse(audience: Audience, user: { kind: UserKind; staffRole: StaffRole | null }): boolean {
  if (audience === 'client') return user.kind === 'CUSTOMER';
  if (user.kind !== 'STAFF' || !user.staffRole) return false;
  return audience === 'staff' ? true : ADMIN_CONSOLE_ROLES.includes(user.staffRole);
}

/** Resolves the caller for one audience from that audience's cookie only.
 * Never throws for bad cookies: an expired or forged token just means "anonymous". */
export function actorMiddleware(db: Db, config: Config, audience: Audience): RequestHandler {
  const sessionCookie = sessionCookieName(config, audience);
  const guestCookie = guestCookieName(config);
  return async (req, res, next) => {
    req.audience = audience;
    req.actor = { kind: 'anonymous' };
    try {
      if (audience === 'client') {
        const guestToken = req.cookies?.[guestCookie];
        if (typeof guestToken === 'string' && guestToken.length > 20) {
          const guest = await db.guest.findUnique({ where: { tokenHash: hashToken(guestToken, config.SESSION_SECRET) } });
          if (guest && guest.expiresAt > new Date() && !guest.claimedByUserId) {
            req.guestId = guest.id;
            req.actor = { kind: 'guest', guestId: guest.id };
          } else {
            res.clearCookie(guestCookie, cookieOptions(config, 0));
          }
        }
      }

      const sessionToken = req.cookies?.[sessionCookie];
      if (typeof sessionToken === 'string' && sessionToken.length > 20) {
        const sessionId = hashToken(sessionToken, config.SESSION_SECRET);
        const session = await db.session.findUnique({
          where: { id: sessionId },
          include: { user: { include: { memberships: { orderBy: { createdAt: 'asc' } } } } },
        });
        const now = new Date();
        const valid =
          session &&
          !session.revokedAt &&
          session.expiresAt > now &&
          session.user.isActive &&
          // A token minted for another app is worthless here, even if it is
          // copied into this app's cookie. A role change takes effect at once.
          session.audience === SESSION_AUDIENCE[audience] &&
          mayUse(audience, session.user);
        if (session && valid) {
          const u = session.user;
          req.actor = {
            kind: 'user',
            sessionId,
            userId: u.id,
            email: u.email,
            name: u.name,
            userKind: u.kind,
            staffRole: u.staffRole,
            emailVerified: !!u.emailVerifiedAt,
            companyIds: u.memberships.map((m) => m.companyId),
            primaryCompanyId: u.memberships[0]?.companyId ?? null,
            companyRole: u.memberships[0]?.role ?? null,
          };
          // Throttled touch so active sessions are visible without a write per request.
          if (now.getTime() - session.lastSeenAt.getTime() > 5 * 60_000) {
            await db.session.update({ where: { id: sessionId }, data: { lastSeenAt: now } });
          }
        } else {
          res.clearCookie(sessionCookie, cookieOptions(config, 0));
        }
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Uploads and new requests need an account unless guest workspaces are switched on. */
export function assertMayCreate(config: Config, req: Request): void {
  if (req.actor.kind !== 'user' && !config.ALLOW_GUEST_QUOTES) throw unauthorized('Please sign in or create an account to continue.');
}

/** Returns the guest workspace for this browser, creating one on first use. */
export async function ensureGuest(db: Db, config: Config, req: Request, res: Response): Promise<string> {
  if (req.guestId) return req.guestId;
  const token = newToken();
  const guest = await db.guest.create({
    data: { tokenHash: hashToken(token, config.SESSION_SECRET), expiresAt: new Date(Date.now() + GUEST_MS) },
  });
  res.cookie(guestCookieName(config), token, cookieOptions(config, GUEST_MS));
  req.guestId = guest.id;
  if (req.actor.kind === 'anonymous') req.actor = { kind: 'guest', guestId: guest.id };
  return guest.id;
}

export function requireUser(req: Request): UserActor {
  if (req.actor.kind !== 'user') throw unauthorized();
  return req.actor;
}

/** Staff and admin routes: a signed-in staff member holding `permission`. */
export function requireStaff(req: Request, permission: Permission): UserActor {
  const actor = requireUser(req);
  if (req.audience === 'client' || actor.userKind !== 'STAFF' || !roleHas(actor.staffRole, permission)) throw forbidden();
  return actor;
}

type Scope = { companyId: { in: string[] } } | { guestId: string };

/** Prisma `where` fragment that limits a customer-facing query to rows the
 * caller owns: their companies, or this browser's guest workspace. Staff get
 * no bypass here; staff read other tenants only through the staff routes. */
export function ownerScope(req: Request): Scope | null {
  const a = req.actor;
  if (a.kind === 'user' && a.companyIds.length > 0) return { companyId: { in: a.companyIds } };
  if (req.guestId) return { guestId: req.guestId };
  return null;
}

export type Owner = { companyId: string | null; guestId: string | null; userId: string | null };

/** Owner for new customer rows: the signed-in customer's company, or this
 * browser's guest workspace until they create an account. */
export async function resolveOwner(db: Db, config: Config, req: Request, res: Response): Promise<Owner> {
  const a = req.actor;
  if (a.kind === 'user' && a.primaryCompanyId) return { companyId: a.primaryCompanyId, guestId: null, userId: a.userId };
  assertMayCreate(config, req);
  const guestId = await ensureGuest(db, config, req, res);
  return { companyId: null, guestId, userId: a.kind === 'user' ? a.userId : null };
}

export function isOwnedBy(row: { companyId: string | null; guestId: string | null }, req: Request): boolean {
  const a = req.actor;
  if (row.companyId && a.kind === 'user' && a.companyIds.includes(row.companyId)) return true;
  return !!row.guestId && row.guestId === req.guestId;
}
