# CADLETE Mfg

The custom-manufacturing ordering site of CADLETE Designs (planned domain: **cadletemfg.com**). Visitors pick a service, upload CAD or Gerber
files, see an instant price or send the job to an engineer, then approve, pay and follow every order in their account. CADLETE staff run
requests, quotations, orders, molds and customers in a separate console, and administrators manage prices and settings in a third.

It is separate from the design website, cadletedesigns.com: different code, domain, hosting, database and cookies. The two sites link to
each other with ordinary links only (see [docs/linking-the-two-websites.md](docs/linking-the-two-websites.md)).

|                 | What                                                                  | Stack                                         | Local address         |
| --------------- | --------------------------------------------------------------------- | --------------------------------------------- | --------------------- |
| apps/client     | **cadletemfg.com**: public site, quote flow, free viewers, and portal | Astro + React + TypeScript + Tailwind         | http://localhost:4400 |
| apps/staff      | Staff console: requests, quotations, orders, molds, CRM               | Astro + React + TypeScript + Tailwind         | http://localhost:4500 |
| apps/admin      | Admin console: pricing, rates, settings, staff, audit log             | Astro + React + TypeScript + Tailwind         | http://localhost:4600 |
| apps/api        | REST API and background worker; the only thing that touches the DB    | Node.js + Express + Zod + Prisma + PostgreSQL | http://localhost:4000 |
| packages/shared | Types, validation rules, API client, job track, weights               | TypeScript + Zod                              |                       |
| packages/ui     | Brand (lockup, icons), components, sign-in forms, 3D and 2D viewers   | React + Tailwind                              |                       |

## What a visitor can do

- **Homepage quote bar.** Service icons across the top (CNC machining, 3D printing, sheet metal, laser cutting, injection molding, vacuum
  casting, die casting, PCB fabrication, PCB assembly, box build, packaging). Each tab shows that service's few essential choices and a drop
  zone, with the price or quote status on the side. PCB fabrication prices a board from typed specs (layers, size, quantity, finish) as a
  labelled estimate, before any file.
- **Quote without an account.** Upload, choose options and see the instant price or estimate as a guest. Sending the request asks for a free
  account and returns to the same draft (the guest workspace moves into the account).
- **Service pages** for all 11 manufacturing and electronics lines, with typical capability figures, materials, finishes, real CADLETE
  project photos, design tips, FAQs and the quote bar preselected.
- **Free CAD viewer** (STEP, IGES, STL, OBJ, 3MF) and **free Gerber viewer**, running entirely in the browser: files are not uploaded unless
  the visitor asks for a quote. Also available inside the portal.
- **The portal** (after sign-in): dashboard with "your move" first, jobs on one seven-stop track, projects, quotations and PDFs, orders with
  stage updates, first-sample approval, shipments and documents, mold passports, repeat parts, billing, team roles and support.

Public pages: `/`, `/services/`, one page per service (`/cnc-machining/` ...), `/tools/cad-viewer/`, `/tools/gerber-viewer/`,
`/how-it-works/`, `/quality/`, `/design-services/`, `/about/`, `/contact/`, `/faq/`, `/legal/terms/` and `/legal/privacy/` (both drafts),
`/sitemap.xml`, `/robots.txt`. Portal: `/dashboard/` and the existing addresses (`/jobs/`, `/request/`, `/order/`, `/molds/` ...).

## Local development

Needs Node 22.12+ and PostgreSQL 15+ (this machine has PostgreSQL 18). Docker is optional and untested.

```bash
npm install

# Database: an isolated cluster in apps/api/.local/pgdata on port 5434
npm run db:start

npm run db:deploy -w @cadlete/api        # apply migrations
npm run db:seed -w @cadlete/api          # demo pricing and a super admin (SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD)

# Four terminals
npm run dev:api
npm run dev:client
npm run dev:staff
npm run dev:admin
```

`apps/api/.env` holds the local settings (copy `apps/api/.env.example` on a new machine and fill `DATABASE_URL`, `TEST_DATABASE_URL`,
`SESSION_SECRET`). On this machine the cluster, the `cadlete_app` role and the `cadlete_mfg` and `cadlete_mfg_test` databases already
exist; their passwords and the local admin password are in `apps/api/.local/` (never committed).

- Emails (including confirm and reset links) are written to the API log in development.
- Demonstration prices are used only when `ALLOW_DEMO_PRICING=true`, are labelled on screen, and are refused in production.
- `ALLOW_GUEST_QUOTES=true` lets visitors price before creating an account (CADLETE Mfg's choice; see the plan).
- `npx tsx scripts/make-sample-files.ts <folder>` (in `apps/api`) writes a sample Gerber ZIP and STL for trying the viewers and the quote
  flow.
- The client copies OpenCASCADE's WebAssembly build into `apps/client/public/vendor/` before `dev` and `build` (git-ignored).

## Checks

```bash
npm run check:boundaries   # apps do not import each other or anything outside the project
npm run lint               # ESLint
npm run format:check       # Prettier
npm run typecheck          # tsc for the API and packages, astro check for the three apps
npm test                   # API tests against the test database (about 7 minutes here)
npm run build              # production builds
```

Never run an app's `astro build` or `astro check` while its `astro dev` is running: the dev server then serves broken React chunks. Stop
the dev server first (and check nothing is still listening on its port).

## Going live

Not live yet. In short: buy the domain at a registrar account separate from cadletedesigns.com; host the API with managed PostgreSQL and a
private volume; build the three apps with `PUBLIC_API_URL` and `PUBLIC_SITE_URL` and host them as static sites on `cadletemfg.com` (customer
site), `staff.` and `admin.`; set the four URL variables on the API; enter real rates, bank details and payment keys in the admin console;
review the draft terms and privacy pages; require two-step sign-in for staff. The full list is in
[docs/CADLETE_Platform_Handoff.md](docs/CADLETE_Platform_Handoff.md) (section 20) and [docs/cadlete-mfg-plan.md](docs/cadlete-mfg-plan.md).

## Documents

| File                                                                         | Contents                                                                           |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [docs/cadlete-mfg-plan.md](docs/cadlete-mfg-plan.md)                         | Decisions taken for CADLETE Mfg, site map, build checklist, what the owner decides |
| [docs/research/competitor-research.md](docs/research/competitor-research.md) | JLCPCB, JLCCNC, PCB Power, MFG.com, Xometry, Fictiv, Protolabs, MakerVerse         |
| [docs/linking-the-two-websites.md](docs/linking-the-two-websites.md)         | How cadletedesigns.com and cadletemfg.com link to each other                       |
| [docs/CADLETE_Platform_Handoff.md](docs/CADLETE_Platform_Handoff.md)         | The full platform specification this project continues                             |
| `docs/architecture.md`, `api.md`, `database.md`, `client-app.md`, ...        | Platform architecture, API, data model, screens, quoting rules, security           |
