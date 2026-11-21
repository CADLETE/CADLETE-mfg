import type { Request } from 'express';
import type { DbOrTx } from './db';
import type { Prisma } from './generated/prisma/client';

export async function audit(
  db: DbOrTx,
  req: Request | null,
  action: string,
  entityType: string,
  entityId: string | null,
  data?: Record<string, unknown>,
): Promise<void> {
  const actor = req?.actor;
  await db.auditLog.create({
    data: {
      actorType: !actor || actor.kind === 'anonymous' ? 'SYSTEM' : actor.kind === 'user' ? 'USER' : 'GUEST',
      actorId: actor?.kind === 'user' ? actor.userId : actor?.kind === 'guest' ? actor.guestId : null,
      action,
      entityType,
      entityId,
      data: (data ?? undefined) as Prisma.InputJsonValue | undefined,
      ip: req?.ip ?? null,
      userAgent: req?.get('user-agent')?.slice(0, 300) ?? null,
    },
  });
}
