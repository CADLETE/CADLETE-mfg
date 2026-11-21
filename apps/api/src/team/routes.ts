import { Router } from 'express';
import type { AppContext } from '../context';
import { changeRole, handOff, handoffBody, invite, inviteBody, removeMember, revokeInvitation, roleBody, teamOverview } from './service';

/** /api/v1/team: the people on the caller's company account. */
export function teamRoutes(ctx: AppContext) {
  const r = Router();
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  r.get('/', async (req, res) => {
    res.json(await teamOverview(ctx, req));
  });

  r.post('/invitations', async (req, res) => {
    res.status(201).json({ id: await invite(ctx, req, inviteBody.parse(req.body)) });
  });

  r.delete('/invitations/:id', async (req, res) => {
    await revokeInvitation(ctx, req, String(req.params.id));
    res.json({ ok: true });
  });

  r.patch('/members/:userId', async (req, res) => {
    await changeRole(ctx, req, String(req.params.userId), roleBody.parse(req.body).role);
    res.json({ ok: true });
  });

  r.delete('/members/:userId', async (req, res) => {
    await removeMember(ctx, req, String(req.params.userId));
    res.json({ ok: true });
  });

  return r;
}

/** POST /api/v1/quotes/:id/handoff: a member asks the team's buyers to confirm a quotation. */
export function handoffRoutes(ctx: AppContext) {
  const r = Router();
  r.post('/:id/handoff', async (req, res) => {
    res.json(await handOff(ctx, req, String(req.params.id), handoffBody.parse(req.body ?? {})));
  });
  return r;
}
