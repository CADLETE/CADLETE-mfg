# CADLETE ordering platform

Quotes, orders and the customer, staff and admin logins. This folder is a
complete project by itself. It shares a repository with the marketing website
and nothing else: no code, no packages, no build, no hosting, no database, no
cookies.

|                 | What                                     | Stack                                         | Local address         |
| --------------- | ---------------------------------------- | --------------------------------------------- | --------------------- |
| apps/client     | Customer app: jobs, quotes, orders, team | Astro + React + TypeScript + Tailwind         | http://localhost:4400 |
| apps/staff      | Staff console: requests, orders, CRM     | Astro + React + TypeScript + Tailwind         | http://localhost:4500 |
| apps/admin      | Admin console: pricing, settings, staff  | Astro + React + TypeScript + Tailwind         | http://localhost:4600 |
| apps/api        | The only thing that touches the database | Node.js + Express + Zod + Prisma + PostgreSQL | http://localhost:4000 |
| packages/shared | Types, validation rules, API client      | TypeScript + Zod                              |                       |
| packages/ui     | Brand theme, components, file viewers    | React + Tailwind                              |                       |

Full documentation is in [docs/](docs/). Start with `docs/architecture.md`; the client app is described in `docs/client-app.md` and what each service asks in `docs/quoting-sop.md`.

## How the pieces are kept apart

**Website and platform.** The website (repository root) never imports from
`crm/`, never installs a `@cadlete/*` package and never calls the API. Its only
link to the platform is an ordinary hyperlink built from one setting
(`PUBLIC_CRM_APP_URL` in the website's `src/config/crm.ts`). The platform never
imports from the website. `npm run check:boundaries` fails if either side
crosses that line.

**The three logins.** Each app is its own origin and its own "audience":

- The API has one slice per app: `/api/v1` (client), `/api/v1/staff`,
  `/api/v1/admin`. Each slice accepts browser requests from its own app's
  origin only, and answers CORS for that origin only.
- Each app has its own sign-in and its own session cookie
  (`cad_client_sid`, `cad_staff_sid`, `cad_admin_sid`; with the `__Host-`
  prefix in production). Cookies are host-only, `HttpOnly` and
  `SameSite=Strict`.
- A session row records which app created it. A token copied into another
  app's cookie is rejected.
- Customers can sign in to the client app only. Staff can sign in to the staff
  console. Only the `ADMIN` and `SUPER_ADMIN` roles can sign in to the admin
  console.
- The API refuses to start if two apps share an origin, if any app shares the
  website's origin, or (in production) if an app URL is not https.

These rules are pinned by `apps/api/tests/separation.test.ts`.

## Local development

Needs Node 22.12+ and PostgreSQL 15+. Docker is optional (see below).

```bash
cd crm
npm install

# Database: an isolated cluster in apps/api/.local/pgdata on port 5433
npm run db:start

# API settings
cp apps/api/.env.example apps/api/.env   # fill DATABASE_URL, TEST_DATABASE_URL, SESSION_SECRET
npm run db:deploy -w @cadlete/api        # apply migrations
npm run db:seed -w @cadlete/api          # demo pricing + an admin (SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD)

# Four terminals
npm run dev:api
npm run dev:client
npm run dev:staff
npm run dev:admin
```

First-time database setup (creating the cluster, the `cadlete_app` role and the
two databases) is described in `docs/implementation-roadmap.md`.

In development, emails are written to the API log, including the links to
confirm an email address or reset a password. Demonstration prices are used
only when `ALLOW_DEMO_PRICING=true`; the API will not start with that setting
in production.

## Checks

```bash
npm run check:boundaries   # website and platform stay separate; apps do not import each other
npm run lint               # ESLint
npm run format:check       # Prettier
npm run typecheck          # tsc for the API and packages, astro check for the apps
npm test                   # API tests against the test database (several minutes on a slow disk)
npm run check              # all of the above except format
```

## Docker

`docker-compose.yml` starts PostgreSQL and the API (`apps/api/Dockerfile`,
built from this folder). **These files have not been run yet**: Docker was not
installed on the machine they were written on. Test them before relying on
them.

## Going live

Not live yet. Before it is:

1. Register the platform's own domain, at a registrar account separate from
   the website's. Suggested hosts: `app.`, `staff.`, `admin.` and `api.` on
   that domain.
2. Host the API (Node 22) with managed PostgreSQL and a private volume for
   uploads, on servers and credentials the website does not share.
3. Build each app with `PUBLIC_API_URL` set and host the three `dist/` folders
   as three separate static sites.
4. Set `CLIENT_APP_URL`, `STAFF_APP_URL`, `ADMIN_APP_URL` and `WEBSITE_URL` on
   the API. Then set `PUBLIC_CRM_APP_URL` on the website so its quote buttons
   link to the client app.
5. Work through `docs/security-threat-model.md` (require staff two-step
   sign-in in the admin console, malware scanning, backups, content security
   policy on the three hosts), enter real prices and the bank details for
   bank transfers in the admin console. Demo prices are never shown to
   customers in production.

## Moving this folder to its own repository

Nothing outside `crm/` is needed to build, test or run the platform, so the
split is one command, with history:

```bash
git subtree split --prefix=crm -b crm-only
git push <new-repo-url> crm-only:main
```

Then delete `crm/` from the website repository and remove the `crm` entries
from the website's `tsconfig.json`, `.vercelignore` and
`src/styles/global.css` (`@source not`).
