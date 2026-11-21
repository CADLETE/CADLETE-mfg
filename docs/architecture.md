# Architecture

The ordering platform is a separate product from the marketing website. It has
its own folder (`crm/`), its own packages, its own servers and, when it goes
live, its own domain. If the website is compromised, the platform is not, and
the other way round.

```
 cadletedesigns.com  (marketing website, static, repository root)
        │
        │  one ordinary hyperlink (PUBLIC_CRM_APP_URL). No code, cookies or API calls.
        ▼
 ┌──────────────── the platform, on its own domain ─────────────────────────────┐
 │                                                                              │
 │  app.<domain>     apps/client   customers        ──►  /api/v1               │
 │  staff.<domain>   apps/staff    CADLETE staff    ──►  /api/v1/staff         │
 │  admin.<domain>   apps/admin    administrators   ──►  /api/v1/admin         │
 │        (three static sites: Astro shells + React islands)                    │
 │                                    │                                         │
 │                                    ▼                                         │
 │  api.<domain>     apps/api      Express 5 · Zod · Prisma 7                   │
 │                                  ├─ PostgreSQL (data, job queue)             │
 │                                  ├─ private file storage (volume / S3 later) │
 │                                  ├─ background worker                        │
 │                                  │    └─ forked analysis child per file      │
 │                                  ├─ SMTP (email)                             │
 │                                  └─ Razorpay (orders, webhooks)              │
 └──────────────────────────────────────────────────────────────────────────────┘
```

## Folder layout

```
crm/
├── apps/
│   ├── client/      customer app            (Astro + React + TypeScript + Tailwind)
│   ├── staff/       staff console           (same stack)
│   ├── admin/       admin console           (same stack)
│   └── api/         REST API + worker       (Node.js + Express + TypeScript + Zod + Prisma + PostgreSQL)
├── packages/
│   ├── shared/      types, Zod schemas, audience constants, browser API client
│   └── ui/          brand theme, React components, sign-in forms, app frame, file viewers
├── docs/
├── scripts/check-boundaries.mjs
├── docker-compose.yml
└── package.json     npm workspaces (apps/*, packages/*)
```

`crm/` is an npm workspace root. Nothing in it is installed or built by the
website, and the website's TypeScript, Tailwind and deploy steps are told to
ignore the folder.

## Separation rules

**Website ↔ platform.** No imports in either direction, no shared packages,
no shared cookies, and the website never calls the API. Enforced by
`scripts/check-boundaries.mjs` (`npm run check:boundaries`), which also fails
if one app imports another app's code. The API refuses to start if any app is
configured on the website's origin.

**Client ↔ staff ↔ admin.** Each app is an _audience_ (`packages/shared/src/audience.ts`):

|                        | Client           | Staff           | Admin                  |
| ---------------------- | ---------------- | --------------- | ---------------------- |
| API slice              | `/api/v1`        | `/api/v1/staff` | `/api/v1/admin`        |
| Allowed browser origin | `CLIENT_APP_URL` | `STAFF_APP_URL` | `ADMIN_APP_URL`        |
| Session cookie         | `cad_client_sid` | `cad_staff_sid` | `cad_admin_sid`        |
| Who may sign in        | customers        | any staff role  | `ADMIN`, `SUPER_ADMIN` |
| Session length         | 30 days          | 12 hours        | 4 hours                |

- **Routing.** `src/app.ts` builds one router per audience. The staff and admin
  routers are mounted first and end in their own 404, so their paths can never
  fall through to the customer routes.
- **Origin guard** (`src/http/security.ts`). A request that names an `Origin`
  must come from that audience's app; reads without an `Origin` (images,
  downloads, PDFs) are checked against the `Referer` when present; every write
  also needs the `X-Requested-With` header. CORS answers that one origin only.
- **Sessions** (`src/auth/actor.ts`). Each router reads its own cookie only. A
  `Session` row stores its audience, so a token copied under another app's
  cookie name is rejected. Eligibility (customer, staff, admin role) is
  re-checked on every request, so a role change or deactivation takes effect
  at once.
- **Cookies.** Host-only (no `Domain`), `HttpOnly`, `SameSite=Strict`, `Secure`
  in production, and named with the `__Host-` prefix in production so a
  sibling host cannot plant or overwrite them.
- **Sign-in.** An account that does not belong in an app gets the same answer
  as an unknown email, and its lockout counter is untouched.

`apps/api/tests/separation.test.ts` covers every row above.

### Recommended production layout

Four hostnames on the platform's own registrable domain: `app.`, `staff.`,
`admin.` (static hosting) and `api.`. Because they share a registrable domain,
`SameSite=Strict` cookies set by `api.` are sent on the apps' API calls, while
the origin guard keeps the three audiences apart.

A stricter alternative is to let each app's host proxy `/api` to the API and
build the apps with an empty `PUBLIC_API_URL`. Each session cookie then lives
on its own app's host and the browser itself never sends it anywhere else. The
API code is the same for both layouts.

## Request pipeline (API)

`pino-http` → `helmet` (CSP `default-src 'none'`) → health probe → payment
webhooks (raw body, before JSON parsing and the guards) → JSON (100 KB) →
cookies → **per audience:** CORS → rate limit → origin + CSRF guard → actor
resolution (that audience's session, plus the guest workspace for the client)
→ routes → error handler.

## Files and the analysis sandbox

1. `POST /files` streams the upload (busboy) to private temp storage with a hard byte cap and SHA-256, never buffering the whole body.
2. The extension, a content signature check on the first 64 KB and per-format size limits must all agree. ZIPs are inspected (entry count, size, compression ratio, unsafe paths) to tell a Gerber set from an archive.
3. The file moves to `objects/YYYY/MM/<uuid>` (server-generated key) and a `file.analyze` job is queued.
4. The worker forks `analyze-child` per file with `--max-old-space-size`, a wall-clock timeout, and an environment containing **no secrets**. Analyzers: mesh (STL/OBJ/3MF), OpenCASCADE via `occt-import-js` (STEP/IGES), DXF (`dxf-parser` + own geometry), Gerber (`whats-that-gerber`, `pcb-stackup`, `gerber-parser`).
5. Results (metrics, issues, readiness) and previews (binary mesh `CDM1`, 2D JSON, board SVGs) are stored; previews are served with `Content-Security-Policy: sandbox` and shown via `<img>` / WebGL.

Production should additionally run the analysis child in an OS-level sandbox (container with cgroup CPU/memory limits, read-only root, no network).

## Background jobs

Postgres table `Job` claimed with `FOR UPDATE SKIP LOCKED`, retries with exponential backoff, dead-lettering, dedupe keys for idempotent enqueue. Job types: `file.analyze`, `email.send`, `quote.followup`. Hourly housekeeping expires quotations. No Redis.

## Pricing

`src/pricing/engine.ts` dispatches to per-service modules (`three-d-printing`, `laser-cutting`, `pcb-fabrication`). Each module has its own Zod parameter schema, configuration schema, customer options (no costs), defaults and formulas. All money is `decimal.js`. Output: a customer outcome and an internal trace (cost lines, margin, confidence) stored with the quote version and the pricing-rule version id.

## Front ends

Each app is a static Astro site. A page is a bare shell (`src/layouts/Base.astro`) holding one React island that loads its data from the API after sign-in, so the built files contain nothing private. Every signed-in page renders inside `AppFrame` (`packages/ui/src/shell.tsx`): sidebar, account block, sign out, and a redirect to that app's sign-in page when there is no session. The redirect is a convenience; access is decided by the API on every call.

- `packages/shared/src/api-client.ts` is the only code that talks to the API. Each app configures it once in `src/lib/api.ts` with its audience, so the staff console can only ever address `/api/v1/staff/...`, and so on.
- `packages/shared/src/schemas` holds the Zod rules for sign-in and sign-up. The API validates with them and the forms reuse them for instant feedback.
- `packages/ui/src/theme.css` is the platform's own copy of the brand tokens. Fonts are self-hosted, so no app makes third-party requests.
- three.js is loaded only when a 3D preview is shown.
- `packages/shared/src/weight.ts` weighs parts (file volume times material density, with the material comparison); `packages/ui/src/weight.tsx` shows it. `packages/shared/src/track.ts` decides where a job stands and whose move it is; `packages/ui/src/security.tsx` holds the two-step sign-in screens both consoles use.

## API modules added in steps 3 to 8

`src/home` (home board, Jobs list, parts), `src/review` (engineer findings), `src/orders/fulfilment.ts` and `staff-routes.ts` (delivery, documents, samples, shipments, payment terms), `src/repeat` (repeat parts), `src/team` (roles, invitations, hand-off), `src/support` (conversations), `src/staff/crm.ts` (pipeline, customers), `src/admin/staff-users.ts` (staff accounts, security setting), `src/auth/totp.ts` and `mfa.ts` (two-step sign-in).

## What is still switched off

The platform runs locally only. The website's quote buttons keep opening the website's own quote request form until `PUBLIC_CRM_APP_URL` is set there. See "Going live" in `../README.md` and the open items in `security-threat-model.md`.
