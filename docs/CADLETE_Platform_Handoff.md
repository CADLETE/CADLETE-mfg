# CADLETE ordering and costing platform: complete handoff

**Date:** 21 November 2026
**Purpose:** give a new Claude session (or a new developer) everything needed to continue or rebuild the CADLETE quotation, costing, order and login platform as its **own website**, separate from the marketing site cadletedesigns.com.
**How to use it:** paste this whole file as the first message of the new session, together with the code folder if you have it (see section 2). Then give the instruction in section 22.

---

## 1. What this is, in one page

CADLETE Designs is a product design and contract manufacturing company (Ahmedabad and Rajkot, India, with a branch in Ludwigsburg, Germany; founded 2017; 28+ people; customers in 18+ countries, mainly the USA, UK, Germany, Canada and Australia).

The goal is an online ordering site in the same category as PCB Power, JLCPCB, PCBWay, Protolabs and Xometry: a customer picks a service, uploads files, sees a price or gets an engineer's quotation, confirms the order, pays, and follows production to delivery. Behind it, CADLETE staff review files, cost jobs from a rate card, build quotations, run orders, and administrators manage prices and settings.

A first version of this platform is **already built and tested locally**. It was developed inside the marketing website's repository in a folder called `crm/`, deliberately isolated from the website. The owner has now decided:

- The login and sign-up entry on the marketing website is **on hold**. The marketing site will not host any of this.
- The platform will become a **new, separate website** on its own domain.

So the job for the next session is to take what exists and turn it into that standalone website. It is not a new invention: the product thinking, data model, API, screens, pricing rules and tests below are all decided and working.

**Current state:** runs on a local machine only. Never deployed. No domain bought. No real prices published. 173 API tests pass.

---

## 2. Two ways to start (read this first)

**Path A (strongly recommended): bring the code.** The `crm/` folder is a complete, self-contained project. Nothing outside it is needed to build, test or run it. Copy the folder to the new project, or split it out with its git history:

```bash
# in the old repository (branch varun_dev)
git subtree split --prefix=crm -b crm-only
git push <new-repo-url> crm-only:main
```

Then the new session reads `README.md` and `docs/` in that folder, runs the checks in section 19, and continues from section 21. This saves weeks: 47 database models, 21 test files and three working apps already exist.

**Path B: rebuild from this document.** If the code cannot be brought over, sections 4 to 18 are a full specification. Build in the order given in section 21. Expect the rebuild to take many sessions; keep the same stack and rules.

Either way, things that must be moved **by hand and never committed to git**: the filled rate sheet (`crm/docs/rates/CADLETE_Rate_Sheet_Filled.xlsx`, confidential prices), `.env` files, and any passwords. The blank rate sheet template (`CADLETE_Rate_Sheet.xlsx`) is safe to share and is needed by the tests.

---

## 3. Rules that are not open for change

These came from the owner over several weeks. Treat them as fixed.

1. **Mandatory stack.** Node.js + Express + TypeScript REST API with Zod validation and layered modules. Astro with React islands + TypeScript + Tailwind for every front end. PostgreSQL + Prisma with migrations. ESLint, Prettier, automated tests, Docker Compose. **Not allowed:** Next.js, NestJS, MongoDB, Firebase, Supabase. No fake API responses. No hardcoded secrets.
2. **Separate from the marketing website.** Different domain, hosting, database, credentials and cookies. If one is hacked the other is not affected. The only connection is an ordinary hyperlink from one to the other.
3. **Own design, never a copy.** Capabilities may match Protolabs, Xometry, JLCPCB or PCB Power. Screens, names and flow must be CADLETE's own, so nobody can claim it was copied. The organising idea is the **job track** (section 8). Do not ask the owner for competitor screenshots.
4. **Never invent CADLETE numbers.** No made-up rates, lead times, capabilities, duty rates, bank details or promises. Demo prices exist only as flagged test data and can never reach a customer in production. The one time promise shown to customers is "We respond to every enquiry within 24 hours".
5. **The server decides prices.** The browser never sends or decides a price or a quoting mode. AI never sets a price.
6. **Costs and margins are staff-only.** Customers never see internal cost, margin, supplier names or the rate card.
7. **Suppliers are never mentioned to customers.** Partner workshops exist only in the staff console.
8. **Design like a senior manufacturing operations specialist.** The customer finishes in a few steps. One request is one service line. Each service has its own short intake. Offer "Not sure" wherever an engineer can decide.
9. **Brand:** white, red `#E8251A`, black `#111111`; Poppins for headings and buttons, Inter for body text. Light theme. Buttons in sentence case.
10. **No competitor or country comparisons** in customer-facing copy. US buyers are the main audience; write in US English ("molding", "aluminum") in new customer copy.
11. **Countries served is always written "18+".**
12. **Verify before calling anything done:** run the checks, open the screen in a browser at desktop and phone width, and look at it.
13. **Git:** work on a development branch. Never push to `main` unless the owner names `main` explicitly for that action.

---

## 4. Architecture

```
 marketing website (static, separate project, separate domain)
        |
        |  one ordinary hyperlink. No shared code, cookies or API calls.
        v
 +---------------- the platform, on its own domain -----------------------+
 |                                                                        |
 |  app.<domain>     apps/client   customers        ->  /api/v1           |
 |  staff.<domain>   apps/staff    CADLETE staff    ->  /api/v1/staff     |
 |  admin.<domain>   apps/admin    administrators   ->  /api/v1/admin     |
 |        (three static sites: Astro shells + React islands)              |
 |                                  |                                     |
 |                                  v                                     |
 |  api.<domain>     apps/api      Express 5, Zod 4, Prisma 7             |
 |                                  |- PostgreSQL (data and job queue)    |
 |                                  |- private file storage (volume)      |
 |                                  |- background worker                  |
 |                                  |    - forked analysis child per file |
 |                                  |- SMTP (email)                       |
 |                                  |- Razorpay (payments, webhooks)      |
 +------------------------------------------------------------------------+
```

### Folder layout (npm workspaces)

```
crm/
  apps/
    client/     customer app          Astro 7 + React 19 + TypeScript + Tailwind 4   :4400
    staff/      staff console         same stack                                     :4500
    admin/      admin console         same stack                                     :4600
    api/        REST API + worker     Node 22, Express 5, Zod 4, Prisma 7, Postgres  :4000
  packages/
    shared/     types, Zod schemas, audience constants, API client, track.ts, weight.ts, delivery.ts
    ui/         brand theme, React components, sign-in forms, app frame, 3D / 2D / PCB viewers
  docs/         architecture, api, database, client-app, quoting-sop, security, roadmap, rates/
  scripts/check-boundaries.mjs
  docker-compose.yml   (written, never run: test before relying on it)
```

Main libraries in the API: `express`, `zod`, `@prisma/client`, `decimal.js` (all money), `@node-rs/argon2` (passwords), `busboy` (streaming uploads), `helmet`, `pino`, `nodemailer`, `pdfkit` (quotation and mold passport PDFs), `occt-import-js` (STEP and IGES through OpenCASCADE), `dxf-parser`, `pcb-stackup` / `whats-that-gerber` / `gerber-parser` (Gerbers), `vitest`. Front end: `three` for 3D, loaded only when a 3D preview is shown. Fonts are self-hosted, so the apps make no third-party requests.

### Front-end pattern

Each app is a static Astro site. A page is a bare shell holding one React island that loads its data from the API after sign-in, so the built files contain nothing private. Every signed-in page renders inside `AppFrame` (sidebar, account block, sign out, redirect to sign-in when there is no session). The redirect is a convenience; access is decided by the API on every call. `packages/shared/src/api-client.ts` is the only code that talks to the API, and each app configures it once with its audience.

### API request pipeline

`pino-http` -> `helmet` (CSP `default-src 'none'`) -> health probe -> payment webhooks (raw body, before JSON parsing) -> JSON (100 KB limit) -> cookies -> **per audience:** CORS -> rate limit -> origin and CSRF guard -> actor resolution -> routes -> error handler.

### Background jobs

A Postgres table `Job`, claimed with `FOR UPDATE SKIP LOCKED`, retries with exponential backoff, dead-lettering, dedupe keys. Job types: `file.analyze`, `email.send`, `quote.followup`. Hourly housekeeping expires quotations; every 10 minutes the worker escalates missed reply and quote deadlines. No Redis.

---

## 5. The three logins and how they are kept apart

|                        | Client           | Staff           | Admin                  |
| ---------------------- | ---------------- | --------------- | ---------------------- |
| API slice              | `/api/v1`        | `/api/v1/staff` | `/api/v1/admin`        |
| Allowed browser origin | `CLIENT_APP_URL` | `STAFF_APP_URL` | `ADMIN_APP_URL`        |
| Session cookie         | `cad_client_sid` | `cad_staff_sid` | `cad_admin_sid`        |
| Who may sign in        | customers        | any staff role  | `ADMIN`, `SUPER_ADMIN` |
| Session length         | 30 days          | 12 hours        | 4 hours                |

- One router per audience. Staff and admin routers are mounted first and end in their own 404, so their paths never fall through to customer routes.
- **Origin guard:** a request naming an `Origin` must come from that audience's app. Reads without an `Origin` (images, downloads, PDFs) are checked against `Referer` when present. Every write also needs the header `X-Requested-With: cadlete-portal`.
- **Sessions:** 256-bit opaque token; only its HMAC is stored (`Session.id`). The row records which app created it (`Session.audience`), so a token copied into another app's cookie is rejected. Eligibility is re-checked on every request, so a role change or deactivation takes effect at once.
- **Cookies:** host-only (no `Domain`), `HttpOnly`, `SameSite=Strict`, `Secure` and the `__Host-` prefix in production.
- **Sign-in:** an account that does not belong in an app gets the same answer as an unknown email, and its lockout counter is untouched. Lockout after 8 failures for 15 minutes. Passwords are argon2id. Reset links are single-use, last 1 hour, and a reset ends every session.
- **Two-step sign-in (TOTP)** for staff and admin, with ten recovery codes. Optional until a super administrator requires it for all staff. Secrets are sealed with AES-256-GCM under a key derived from `SESSION_SECRET`. Customers have no two-step sign-in yet.
- The API **refuses to start** if two apps share an origin, if an app shares the marketing website's origin, or (in production) if an app URL is not https, or if demo pricing is switched on.
- `scripts/check-boundaries.mjs` fails if the apps import each other or anything outside the project.

All of this is pinned by `apps/api/tests/separation.test.ts`.

**Recommended production layout:** four hostnames on the platform's own domain: `app.`, `staff.`, `admin.` (static hosting) and `api.`. A stricter alternative is to let each app's host proxy `/api` to the API and build the apps with an empty `PUBLIC_API_URL`; the API code is the same for both.

---

## 6. Product: three quoting modes

| Mode                         | When                                                                                                                                        | What the customer sees                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| **Instant**                  | File analysed cleanly, all options valid, published real rates exist, confidence at or above the threshold, order below the instant ceiling | A price they can approve, with validity date, quantity breaks and lead time                 |
| **Preliminary estimate**     | A price can be computed but needs an engineer (units unconfirmed, file issues, thin features, above the ceiling, low confidence)            | A labelled range (plus or minus a configurable %). Cannot be accepted                       |
| **Engineer review / manual** | No reliable automatic price, or the service is review-only                                                                                  | "An engineer is reviewing your files and requirements". The request goes to the staff queue |

**Honesty rules built into the product**

- Labels are explicit: "Instant quote", "Preliminary estimate", "Engineer quote", "Demonstration pricing".
- Shipping is never priced automatically. Tax appears only when the billing country has a configured rule.
- A format is called "supported" only when upload, parsing, preview and validation all work. STEP and IGES are "partial" (volume is measured on a fine tessellation). DWG and native CAD are accepted for engineer review only.
- Geometry is never modified. Analysis works on a measuring copy; the original is stored untouched.
- Earlier prices are history, not offers. Only a repeat part with an agreed price list has a standing price.

---

## 7. The 16 service lines and what each asks

One request = one service line. A product needing molded parts, a PCB assembly and a box build is three requests inside one project. Source of truth: `apps/api/src/catalog/services.ts`. **Bold** = required. Everything else is optional and folded away. Questions sit in sections: essentials, tooling, finish, quality, delivery. Fields support `showIf` / `hideIf`; answers to hidden questions are ignored, not rejected. The API builds a Zod schema from the field list and validates answers server side.

### Manufacturing (8)

| Slug                      | Name                        | Mode            | Files                                                   | Questions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------- | --------------------------- | --------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `3d-printing`             | 3D Printing (FDM, SLA, MJF) | Instant         | STL, OBJ, 3MF, STEP, IGES (priced); native CAD (review) | Per part: process, **material**, color, layer height, infill (FDM), finish, **units confirmed**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `laser-cutting`           | Laser Cutting               | Instant         | DXF (priced); DWG (review)                              | Per part: **material**, **thickness**, finish, deburr, has bends (bends send it to an engineer)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `cnc-machining`           | CNC Machining               | Engineer review | STEP, IGES, STL, native CAD                             | **Material** (Aluminium 6061, 7075, Stainless 304, 316, Mild steel, Brass, POM, Nylon, Other / not sure); threaded holes or inserts; surface finish (As machined, Bead blasted, Anodised, Hard anodised, Powder coated, Plated, Other); color when coated; tightest tolerance                                                                                                                                                                                                                                                                                                                                    |
| `sheet-metal-fabrication` | Sheet Metal Fabrication     | Engineer review | DXF, STEP, IGES, DWG, native CAD                        | **Material** (Mild steel CRCA, Galvanised steel, Stainless 304, Aluminium 5052, Other); thickness 0.3 to 25 mm; operations (Bending, Welding, PEM hardware, Tapping, Countersinking); finish (None, Powder coat, Zinc plating, Brushed, Other); color for powder coat                                                                                                                                                                                                                                                                                                                                            |
| `injection-molding`       | Injection Molding & Tooling | Engineer review | STEP, IGES, STL, native CAD                             | What is needed (new mold and parts / parts from a mold I already have / mold only / not sure); **plastic** (ABS, PP, PC, PC/ABS, Nylon PA6/PA66, POM, TPE/TPU, Other); **annual volume**; first order quantity. Tooling block: tooling type (prototype or bridge aluminium / production steel / recommend one), cavities (1, 2, 4, 8, not sure), total parts over product life; or a description of the existing mold. Finish: SPI A/B polished, SPI C/D matte, textured; color; secondary operations (threaded inserts, overmolding, pad printing, ultrasonic welding, assembly); crowdfunding product checkbox |
| `vacuum-casting`          | Vacuum Casting              | Engineer review | STL, STEP, IGES, native CAD                             | **Material** (ABS-like PU, PP-like PU, Rubber-like PU, Clear PU, Other); finish; color                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `die-casting`             | Die Casting                 | Engineer review | STEP, IGES, native CAD                                  | **Alloy** (Aluminium ADC12, A380, Zinc Zamak 3, Zamak 5, Not sure); **annual volume**; total parts over product life; post-machining; finish (As cast, Powder coat, Plating, Anodising); color; tightest tolerance                                                                                                                                                                                                                                                                                                                                                                                               |
| `packaging`               | Product Packaging           | Engineer review | PDF, image, DXF, office documents (file optional)       | **Box style** (Mailer, Rigid two-piece, Folding carton, Sleeve, Not sure); **inner size L x W x H**; **quantity**; material (Corrugated E-flute, Kraft board, SBS board, Rigid greyboard); printing (Unprinted, Outside only, Outside and inside); inserts (None, Cardboard, Foam, Molded pulp)                                                                                                                                                                                                                                                                                                                  |

### Electronics (3)

| Slug              | Name                 | Mode            | Files                                               | Questions                                                                                                                                                                                                                                                                                 |
| ----------------- | -------------------- | --------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pcb-fabrication` | PCB Fabrication      | Instant         | Gerber ZIP (priced); single Gerber layers, Excellon | Per board, read from the Gerbers and confirmed by the customer: layers, width, height, thickness, copper weight, surface finish, solder mask color, silkscreen color, electrical test, quantity                                                                                           |
| `pcb-assembly`    | PCB Assembly (PCBA)  | Engineer review | Gerber ZIP, BOM spreadsheet, Excellon               | Bare boards (CADLETE makes them / I supply them); **components** (Turnkey / Consigned / Partial); **assembly sides** (Top only / Top and bottom); technology (SMT, Through-hole, BGA or fine pitch); firmware programming; testing (Visual or AOI only / Functional); also need box build |
| `box-build`       | Box Build & Assembly | Manual          | STEP, IGES, Gerber ZIP, spreadsheet (file optional) | What is included (PCBA, Enclosure, Cable harness, Firmware loading, Functional test, Packaging, Fulfilment); how ready the design is; first build quantity; annual volume                                                                                                                 |

### Design and engineering (5), all Manual, file optional

| Slug                  | Name                           | Questions                                                                                                                                  |
| --------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `product-development` | Complete Product Development   | **Where are you now** (Just an idea / Sketches or references / CAD exists / A prototype exists / Ready for production); disciplines needed |
| `mechanical-design`   | Mechanical & Industrial Design | **Where are you now**; work needed (concept, 3D CAD, enclosure, DFM, renders, 2D drawings, reverse engineering); how it will be made       |
| `pcb-design`          | PCB & Electronics Design       | **Where are you now**; work needed; main controller; connectivity; power source; markets where it will be sold                             |
| `firmware-software`   | Firmware & Software            | **Where are you now**; work needed (firmware, mobile app, web dashboard, back end and APIs, IoT cloud); hardware or platform               |
| `custom-project`      | Something else                 | A description                                                                                                                              |

### Closing questions (the same on every request, so customers learn them once)

- **Manufacturing and electronics:** inspection needed (standard check before packing / measured report on a sample / on every part / not sure); standards or approvals the parts must meet (free text); documents needed (certificate of conformance, material certificate, dimensional report, first article report, RoHS / REACH declaration); date needed; target price; customer reference or PO number; NDA wanted.
- **Design and engineering:** target timeline; budget if any; reference or PO number; NDA wanted.

### Stage guidance on the Service step

The customer can say where they are; matching services are marked "Good fit" and listed first. Nothing is hidden.

| Stage       | Marked as a good fit                                                                                                         |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Prototype   | 3D printing, CNC machining, laser cutting, vacuum casting, PCB fabrication, PCB assembly                                     |
| Low volume  | CNC machining, sheet metal, vacuum casting, injection molding (bridge tooling), laser cutting, PCB fabrication, PCB assembly |
| Production  | Injection molding, die casting, sheet metal, CNC machining, PCB assembly, box build, packaging                               |
| Design help | The four design lines and "Something else"                                                                                   |

---

## 8. The job track (the platform's own organising idea)

A **job** is one request together with the quotation and the order that grow out of it. It moves along seven stops:

```
Brief -- Engineer review -- Quotation -- Order -- Production -- Quality check -- Delivery
```

At every stop the job is in exactly one pair of hands: **Your move** (waits for the customer), **With CADLETE**, **Delivered**, or **Closed** (declined, expired, cancelled).

The rule is **one function**, `trackOf` in `packages/shared/src/track.ts`. The API uses it for lists and counters; the apps use it to draw the track. No screen maps a status to customer wording on its own. There are no separate "Quotes" and "Orders" lists.

| Request or order status                                                                       | Stop            | Turn             | Headline                                                                               |
| --------------------------------------------------------------------------------------------- | --------------- | ---------------- | -------------------------------------------------------------------------------------- |
| Request `DRAFT`                                                                               | Brief           | You              | "Brief started, not sent yet" (button: Finish and send)                                |
| `NEEDS_INFO` with an open must-change finding                                                 | Review          | You              | "Our engineer asks for a change to your design" (See what to change)                   |
| `NEEDS_INFO` otherwise                                                                        | Review          | You              | "We have a question for you" (Answer)                                                  |
| `NEW`, `FILES_PROCESSING`, `READY_FOR_INSTANT_QUOTE`, `UNDER_ENGINEERING_REVIEW`              | Review          | CADLETE          | "An engineer is reviewing your brief"                                                  |
| `COSTING`, `APPROVAL_REQUIRED`                                                                | Quotation       | CADLETE          | "We are preparing your quotation"                                                      |
| `NEGOTIATION`                                                                                 | Quotation       | CADLETE          | "We are revising your quotation"                                                       |
| `QUOTE_SENT`                                                                                  | Quotation       | You              | "Your quotation is ready for your decision" (Review quotation)                         |
| `REJECTED` / `EXPIRED`                                                                        | Quotation       | Closed           | declined / expired                                                                     |
| Order `CONFIRMED`, `ENGINEERING_REVIEW`, `PROCUREMENT`, `PRODUCTION_SCHEDULED` with money due | Order           | You              | "Payment due before production starts" (Pay now)                                       |
| Same statuses, nothing due                                                                    | Order           | CADLETE          | Order confirmed / final engineering check / buying materials / production is scheduled |
| `SAMPLE_APPROVAL`, sample waiting                                                             | Production      | You              | "First sample is ready for you to approve" (See the sample)                            |
| `SAMPLE_APPROVAL`, changes requested                                                          | Production      | CADLETE          | "We are reworking the sample after your comments"                                      |
| `IN_PRODUCTION`                                                                               | Production      | CADLETE          | "In production"                                                                        |
| `QUALITY_INSPECTION`, `READY_TO_DISPATCH`                                                     | Quality check   | CADLETE          | Being inspected / inspected and packed                                                 |
| `SHIPPED`                                                                                     | Delivery        | CADLETE          | "On its way to you"                                                                    |
| `DELIVERED`, `COMPLETED`                                                                      | Delivery        | Delivered        | Delivered                                                                              |
| `ON_HOLD`                                                                                     | Where it paused | CADLETE (paused) | "On hold. See the latest update"                                                       |
| `CANCELLED`                                                                                   | Order or Brief  | Closed           | Cancelled                                                                              |

Jobs list views: all, your move, with CADLETE, unsent briefs, finished.

---

## 9. Customer app (apps/client)

### Design rules

1. A few steps, not a long form. A simple part goes from upload to "sent" in four steps and about two minutes.
2. Service first. From then on the customer sees only that service's questions.
3. Ask once. Name, company, country and phone are asked at sign-up and never again. A request has no contact form.
4. Required means required: two to four answers per service.
5. Always say whose move it is.
6. What is waiting for the customer comes first.
7. Honest numbers (section 6).

### Screens

| Screen                                          | Address                             | Purpose                                                                                                                                                                                                                |
| ----------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign up                                         | `/register/`                        | Title, first and last name, company, country, email, password with strength meter, phone, postal code. Only name, country, email and password are required                                                             |
| Join a team                                     | `/join/?token=`                     | From an invitation email. Email is fixed; the person adds a name and password                                                                                                                                          |
| Sign in, forgot / reset password, confirm email | `/login/` and others                | Split screen: brand panel on the left, form on the right                                                                                                                                                               |
| Home                                            | `/`                                 | Two lanes: **Your move** (each card with its button) and **With CADLETE**. Above: confirm your email, an unsent brief, support replies. Below: start something new (Make parts / Build electronics / Design a product) |
| Jobs                                            | `/jobs/`                            | Every job with its track. Search by part, project, order reference or PO number                                                                                                                                        |
| Projects                                        | `/projects/`, `/project/?id=`       | One project per product; a project page lists its jobs                                                                                                                                                                 |
| New quote                                       | `/quotes/new/`                      | The four-step flow below                                                                                                                                                                                               |
| Job page                                        | `/request/?id=`                     | Track, engineer card (the named owner), engineer review, quotation and PDF, parts with viewers, delivery and import answers, messages                                                                                  |
| Confirm order                                   | `/confirm/?quote=`                  | Three blocks: where it goes, who is billed, how it is paid. Nothing is charged on this page                                                                                                                            |
| Order page                                      | `/order/?id=`                       | Track, first-sample sign-off, amount due and how to pay, shipments with tracking, stage updates with photos and video, delivery and billing details, documents, items                                                  |
| Parts                                           | `/parts/`                           | **Repeat parts** (agreed price: type a quantity, order again) and everything ever sent for a quotation, with "Quote again"                                                                                             |
| Molds                                           | `/molds/`, `/mold/?id=`             | Tools the customer owns, each with its passport (section 12)                                                                                                                                                           |
| Billing                                         | `/billing/`                         | Ordered, paid, due now and balance per currency; every order, payment, invoice and PO                                                                                                                                  |
| Team                                            | `/team/`                            | People and roles, invitations, leave the account                                                                                                                                                                       |
| Support                                         | `/support/`, `/support/thread/?id=` | Conversations by topic (job, order, billing, delivery, quality, account, other), each either your move or with CADLETE                                                                                                 |
| Settings                                        | `/settings/`                        | Profile, company and billing details, delivery addresses, password                                                                                                                                                     |

### The quote flow

```
 [Project bar: choose or create a project at any step]

 1 Service --> 2 Files --> 3 Parts --> 4 Send --> Job page
```

- **Service.** Optional stage chip, then one of 16 lines in three groups.
- **Files.** Drag and drop. Files are measured in the background while the customer continues. Drafts are saved on the server after every change and resume after a refresh.
- **Parts sheet.** One row per part: status (measuring, ready, options needed, engineer will check), quantity, price each when there is an instant price, weight. Tick several rows to set one quantity, copy one part's options and note to the others, or remove them. The same file can be listed twice for a second quantity or material. Opening a row shows the viewer, the part's options and a note. A checklist beside the price says what is still missing, so the button is never greyed out without a reason. Then the service's own questions.
- **Send.** One summary screen: service, project, parts with notes, answers, the contact the reply goes to, what happens next. No contact form. Nothing is ordered here.

### Engineer review

After a job is sent, the engineer raises **findings**: **must change** (the part cannot be made, or made well, as drawn) or **suggestion**. They are shared in one go. For each, the customer sends a revised file (the part's revision goes up; the earlier file stays on record), keeps the design (suggestions only), or asks a question. A firm quotation cannot be issued while a shared must-change finding is open. Engineers close a finding as resolved or waived, with a note the customer sees. Shared findings cannot be edited.

### Delivery and import

On a sent job the customer answers: delivery terms in plain words (to the door duty paid = DDP, to the door with the customer paying duty = DAP, to the Indian port = FOB, collected from CADLETE = EXW, or not sure), country, city, postal code, business or home address, speed. For door delivery only: importer of record, a continuous customs bond (United States), the import ID the country uses (EIN or CBP number, EORI, BN, ABN, UEN), VAT or GST registration, HS code if known. Only terms and country are required.

### Confirming an order and after

- **Who may confirm:** owners, admins and buyers. A member sees "Ask a buyer to confirm"; the buyers get an email.
- **Payment route:** online (Razorpay, when keys are set), bank transfer (bank details from admin settings, per currency), or purchase order (number required, document optional). Finance can set the amount due before production for one order, and standing terms per company.
- **First sample:** CADLETE posts a video link and photos; the order becomes the customer's move. Approve (the run is scheduled) or ask for changes (another round).
- **Shipments:** carrier, tracking number and link; the customer gets an email.
- Approving a quotation and paying need a confirmed email address. Accepting is idempotent: one order per quotation, even under concurrent clicks.

### Repeat parts

When a part has been made, finance or an admin can agree a price list (quantity breaks, production time, validity date, conditions). Ordering raises a ready quotation at that price. A larger quantity never costs more per part. An expired agreement cannot be ordered.

### Teams

| Role   | Can do                                                                                       |
| ------ | -------------------------------------------------------------------------------------------- |
| Owner  | Everything, including the team, company details and other owners                             |
| Admin  | Everything except making or changing owners                                                  |
| Buyer  | Confirms orders and pays; sees every job                                                     |
| Member | Starts and follows jobs, answers engineers, approves samples; asks a buyer to confirm orders |

Everyone on an account sees the company's jobs. Invitations are single-use, expire after 14 days, and only create new accounts. A company always keeps one owner.

### Part weight

Every part made by 3D printing, laser cutting, CNC, sheet metal, injection molding, vacuum casting or die casting shows its weight: volume measured from the file times the density of the chosen material, per part and for the quantity, with a comparison across every material the service offers. One function, `weighPart` in `packages/shared/src/weight.ts`. FDM is weighed at the chosen infill. DXF uses outline area times thickness. Densities are typical published values, never a guarantee; an open model has no volume and so no weight. A test fails if a service gains a material without a density.

### Full 3D view

Every 3D preview opens a full-window studio (`packages/ui/src/viewers/ModelStudio.tsx`): model tree (select, hide, show only), explode slider, standard views, wireframe, point-to-point measuring, full screen, per-part size, volume, surface area, triangles and weight, and a color palette whose swatches drag onto parts. Colors are a viewing aid stored in the browser; the uploaded file is never changed.

---

## 10. Staff console (apps/staff)

Pages: Dashboard, Requests (queue with search, status, assignment and deadline filters), Request detail, Quote builder, Approvals, Orders and Order detail, Owners, Leads and pipeline, Customers and Customer detail, Repeat parts, Molds (tools) and Tool detail, Suppliers, Support inbox, Security (own two-step sign-in).

- **Request detail:** viewers for every file, original downloads (audited), the customer's answers, the automatic pricing trace (cost lines, confidence, margin) for roles allowed to see costs, internal notes, customer messages, status and owner, engineer findings, cost estimates, AI review draft, delivery answers.
- **Quote builder:** firm quotations and estimates with typed lines (part, tooling, engineering, finishing, inspection, packaging, shipping, service, discount, custom), server-computed totals and margin, versions and revisions, branded PDF, "Add to quote" from a cost estimate, "Delivered price" calculator.
- **Approval policy:** discount, low margin, high value, tooling and manual-override checks. Nobody approves their own exception.
- **Orders:** status timeline (customer-visible or internal), stage updates with photos and a video link, offline payment recording, documents (PO, proforma, invoice, packing list, inspection, first article, CMM, dimension report, material certificate, conformance certificate, sample media, shipping documents), first-sample rounds, shipments, per-order payment terms, a Production panel (made by CADLETE or by a partner, internal only).
- **Named job owner:** every submitted request gets one owner: the engineer who ran the customer's earlier jobs (or their cover while on leave), else the least busy engineer who takes that service and has room. Reply and quote deadlines (default 2 hours and 24 hours, an admin setting), first reply and first quote recorded, missed deadlines escalated once. Owners page: needs an owner, overdue, engineers, my leave and cover.
- **CRM:** lead pipeline (stages New, Contacted, Qualified, Customer, Lost; owner, follow-up dates, notes), customer accounts, payment terms per company.

### Staff steps (the operating procedure)

| #   | Step                                                                | Owner                   | System state                                              |
| --- | ------------------------------------------------------------------- | ----------------------- | --------------------------------------------------------- |
| 1   | Triage: open the request, assign an engineer, send the NDA if asked | Sales                   | `NEW` or `UNDER_ENGINEERING_REVIEW`                       |
| 2   | Manufacturability review                                            | Engineer                | `UNDER_ENGINEERING_REVIEW`                                |
| 3   | Raise findings and share them in one go                             | Engineer                | `NEEDS_INFO` while a must-change point waits              |
| 4   | Costing: build the quotation with typed lines                       | Engineer                | `COSTING`                                                 |
| 5   | Approval when policy requires it                                    | Finance or admin        | `APPROVAL_REQUIRED`                                       |
| 6   | Issue the quotation                                                 | Engineer                | `QUOTE_SENT`, PDF                                         |
| 7   | Customer approves, asks for changes or declines                     | Customer                | `ACCEPTED` then `CONVERTED`, `NEGOTIATION`, or `REJECTED` |
| 8   | Order confirmed; advance payment as per terms                       | Finance                 | Order `CONFIRMED`                                         |
| 9   | Production with visible updates                                     | Production              | through `IN_PRODUCTION`                                   |
| 10  | First-sample sign-off                                               | Production and customer | `SAMPLE_APPROVAL`                                         |
| 11  | Quality inspection and documents                                    | Quality                 | `QUALITY_INSPECTION`                                      |
| 12  | Dispatch and delivery                                               | Production              | `READY_TO_DISPATCH`, `SHIPPED`, `DELIVERED`               |
| 13  | Invoice and documents uploaded to the order                         | Finance and quality     | Order documents                                           |
| 14  | Repeat price, when the customer will order again                    | Finance or admin        | Repeat part                                               |

### Staff roles and permissions

Permissions: `requests:read`, `requests:manage`, `quotes:build`, `quotes:approve`, `pricing:read`, `pricing:manage`, `pricing:view_costs`, `files:read_any`, `leads:manage`, `users:manage`, `audit:read`, `orders:read`, `orders:manage`, `payments:record`.

| Role               | Permissions                                                                               |
| ------------------ | ----------------------------------------------------------------------------------------- |
| SALES              | requests read and manage, quotes build, files read, leads manage, orders read             |
| ENGINEER           | requests read and manage, quotes build, files read, pricing read, view costs, orders read |
| PRODUCTION_MANAGER | requests read, files read, orders read and manage                                         |
| QUALITY_CONTROL    | requests read, files read, orders read and manage                                         |
| FINANCE            | requests read, quotes approve, pricing read, view costs, orders read, payments record     |
| ADMIN              | everything except `users:manage`                                                          |
| SUPER_ADMIN        | everything                                                                                |

Customers never hold these; customer access is decided by company ownership.

---

## 11. Admin console (apps/admin)

Only `ADMIN` and `SUPER_ADMIN` can sign in. Pages: Pricing rules, Rates (rate card), Settings, Audit log, Staff, Security.

- **Pricing rules:** versioned rule sets per instant service, validated against that service's Zod schema, draft -> published -> archived. Published versions are immutable. Publishing needs an explicit "these are real rates" confirmation.
- **Rates:** upload the filled rate sheet, review, publish, create draft rules from it (section 13).
- **Settings:** commercial (tax rules per country, untaxed note), approvals (thresholds), payments (advance %, bank details, one bank account per currency: INR, USD for ACH or wire, EUR for SEPA, GBP), ownership (reply and quote deadlines, auto-assign), tooling (ownership statement), duties (the duty table), security (require two-step sign-in for all staff).
- **Staff accounts** (super administrator only): create with name, email and role; the person gets an emailed 72-hour link to choose a password; change role, switch off, reset two-step sign-in. One super administrator always stays; nobody changes their own role. Owner profile per engineer: title, services, capacity, auto-assign, leave, cover, the phone number customers see.
- **Audit log:** append-only record of security and commercial events, with actor name and email.

---

## 12. Mold passport and production transparency

- **Mold passport.** Each tool the customer owns is a record (`Tool`: injection mold, die casting die, or other; statuses in manufacture, trial, active, maintenance, stored, transfer requested, transferred, retired). It has a log of trials, sample approval, production runs with a shot counter, maintenance, repairs and moves, photos, and a passport PDF. The customer can "ask to move this tool" (order roles only). Staff have a Molds page, a tool page, and a tools panel on the order. The ownership wording comes from an admin setting.
- **Production transparency.** Staff post stage updates with photos and a video link to the order timeline; the customer is emailed. First article inspection and CMM reports are document types.

---

## 13. Pricing and costing (the "costing module")

There are two layers. **Instant pricing** runs automatically for three services. **Cost estimates** are an engineer's tool for everything else. Both read CADLETE's rates from data, never from code.

### 13.1 Instant pricing engine (`apps/api/src/pricing`)

`engine.ts` dispatches to one module per service. Each module has: a Zod parameter schema (the rule set an admin edits), a configuration schema (what the customer chooses), customer options (never costs), and formulas. All money uses `decimal.js`. The output is a customer outcome plus an internal trace (cost lines, margin, confidence) stored on the quote version with the pricing-rule version id, so any historical price can be explained.

**Common parameters on every rule set:** `marginPct`, `minimumPartPrice`, `minimumOrderValue`, `quantityDiscounts` (minimum quantity and %), `leadTimes` (code, name, days, price multiplier), `instantMaxOrderValue` (above it an engineer confirms), `instantMinConfidence` (0 to 100), `estimateRangePct`, `validityDays`.

**Unit price** = unit cost x (1 + margin) x (1 - quantity discount) x lead-time multiplier, where unit cost = per-unit cost lines + one-time costs / quantity. **A discount never takes the price below cost** (it stops at cost and the trace records it). Then the minimum part price, the item minimum (for example the minimum fabrication charge per PCB design) and the minimum order value apply. Tax is added only when a rule exists for the billing country.

**Mode decision:** incomplete options -> incomplete; any item the module cannot price -> review required; an "estimate" item or confidence below the threshold -> preliminary estimate; total above the instant ceiling -> preliminary estimate; otherwise instant. Confidence label: 80+ high, 55+ medium, else low. Rules older than 180 days lose 10 points.

**3D printing** (per part)

```
material  = effective volume x density x price/kg x (1 + waste)
            FDM effective volume = V x (shell + (1 - shell) x infill) x (1 + support)
            SLA / MJF effective volume = V x (1 + support)
machine   = FDM: effective volume / deposition rate x layer factor x rate/h
            SLA: layers x layer seconds x layer factor x rate/h, shared by the parts
                 that fit on one platform
            MJF: bounding-box volume x bed cost
post-proc = per part + per cm2 of surface
finish    = per part + per cm2 of surface
setup     = per unique part, spread over quantity
QC        = per part
```

Parameters: technologies (rate per hour, setup fee, build volume, support and waste factors, minimum feature, layer options), materials (technology, density, price per kg, colors), FDM shell fraction, infill options, finishes, QC per part. The model assumes the part is printed on its largest face and says so.

**Laser cutting** (per part)

```
material = (bounding box + 2 x edge margin) area / sheet utilisation x sheet price per m2
cutting  = (cut length / cut speed + pierces x pierce time) x machine rate
           or, when the rate card gives them: cut metres x price per metre + pierces x price per pierce
handling = per part
finish   = net area x rate per m2 + per part
deburr   = per part + per metre of cut edge
setup    = per unique part, spread over quantity
```

Bending is not priced: any bend line sends the item to an engineer.

**PCB fabrication** (per board)

```
board   = area cm2 x rate per cm2 (by layer count) x thickness multiplier x copper multiplier x mask color multiplier
finish  = area cm2 x finish rate per cm2
e-test  = per board, optional
setup   = engineering fee per design (by layer count) + finish setup, spread over quantity
minimum = each design is charged at least minimumFabPerDesign
```

Size and layer count come from the Gerber analysis. A customer value that contradicts the detected value sends the item to an engineer.

### 13.2 The rate card (`apps/api/src/rates`)

CADLETE's own costs and prices live in one Excel sheet, one tab per process: General, 3D Printing, CNC Machining, Laser Cutting, Sheet Metal, Injection Molding, Vacuum Casting, Metal Casting, Surface Finishing, PCB Fabrication, PCB Assembly, Box Build, Packaging, Shipping. 372 rows.

- **Column G holds a fixed code per row** (for example `cnc.machine.vmc3`). The importer reads rows by code, so codes must never change.
- Empty rates are `XX`. `NO` means the process or option is not offered. A note starting "Approx." marks a rate to check; every estimate using one is flagged.
- **Flow:** an admin uploads the filled sheet (2 MB limit, ZIP safety limits) -> it becomes a draft card showing unfilled rows, "not offered" rows, "Approx." rows and every change against the published card -> publish with the real-rates confirmation (the old card is archived) -> "Create draft rules from this card" makes draft pricing versions for 3D printing, laser cutting and PCB fabrication, keeping technical values (speeds, build sizes) from the current version and reporting each -> an admin checks and publishes each.
- **The filled sheet is confidential.** It is git-ignored, never used in tests, never emailed. Tests build their cards from the blank template with deliberately different numbers.
- **Known issue for the owner to decide:** with a 30% margin, a discount above 23.1% sells below cost. The filled sheet has 25% at 1,000+ and 20% at 500+. The platform stops at cost, but those quantities then earn almost nothing. Lower the top discounts or raise the margin.
- **Second known issue:** the sheet has minimums (injection molding and die casting 1,000 parts, box build 50 units, packaging 500 boxes) while the marketing site says "no minimum order quantity". The platform treats a quantity below a minimum as "engineer confirms", not a refusal.

### 13.3 Cost estimators (`apps/api/src/costing`, staff only, needs `pricing:view_costs`)

On the staff request page, "Cost estimates". Each estimator turns the part's measured geometry and the engineer's inputs into cost lines using only the published card. The few technical constants the card does not hold are named in the estimate so the engineer can challenge them. Estimates are saved; "Add to quote" turns one into quotation lines. **An engineer reviews every estimate. The price is never set by software alone.**

| Estimator                            | How it works                                                                                                                                       | Named constants                                                                                                                                           |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CNC machining                        | Stock from the bounding box plus allowance; removal time from removed volume; finishing time from surface area; setups; CAM; finishing; inspection | 3 mm stock allowance; 2.5 min handling per setup; typical 3-axis removal and finishing rates per material                                                 |
| Sheet metal                          | Cut metres and pierces from the flat pattern, bends, welding, hardware, finish                                                                     | Grade to cutting-price row map                                                                                                                            |
| Injection molding (preliminary)      | Mold as tooling lines; shot weight; cycle time; press class from clamp force; minimum run warning                                                  | Cooling seconds about 2 x wall thickness squared (mm), plus 6 s for fill, pack and eject; clamp force from projected area with 20% margin; 2% masterbatch |
| Die casting (preliminary)            | Die as tooling; cycle time; trimming; machining                                                                                                    | Cycle 15 s zinc, 40 s aluminium                                                                                                                           |
| Investment, sand and gravity casting | Pattern or tooling, pour weight, finishing                                                                                                         |                                                                                                                                                           |
| Vacuum casting                       | Master, silicone mold, PU per part                                                                                                                 | 25% pour loss                                                                                                                                             |
| PCB assembly                         | Setup, stencil, placements, through-hole, programming, test                                                                                        |                                                                                                                                                           |
| Box build                            | Task minutes x labour rate                                                                                                                         |                                                                                                                                                           |
| Packaging                            | Board area, printing, inserts, tooling (die, plates)                                                                                               |                                                                                                                                                           |

`priceEstimate` applies the card's margin, quantity discount (never below cost) and express charge; tooling carries the margin and no discount; minimum part and order prices apply.

### 13.4 Delivered price (`apps/api/src/delivery`)

In the quote builder, "Delivered price" uses the customer's delivery and import answers, the card's Shipping tab and the admin duty table to price: packing, export handling, freight by courier, air (volume weight), LCL (1 m3 minimum) or FCL, insurance, door delivery, broker, duty and import tax. Every mode is priced side by side. The chosen one is added as a shipping line and an estimated duty line with the terms sentence and the date the duty rate was checked. Freight and duty lines carry no unit cost, so they stay out of the margin check.

**The duty table is empty until finance enters checked, dated, sourced rates** (country, HS prefix, duty % on FOB or CIF value, import tax %, date checked, source; the longest matching HS prefix wins). Never invent a duty rate.

### 13.5 Currencies and payment terms

Quotations in INR, USD, EUR or GBP. Estimates and delivered prices convert with the rate card's exchange rate plus its buffer. Payment terms per company (advance %, days after invoice for the balance, wording) are set by finance, shown at checkout, and copied onto each new order.

---

## 14. Files and the analysis sandbox

1. `POST /files` streams the upload to private temp storage with a hard byte cap and SHA-256, never buffering the whole body.
2. Extension, a content signature check on the first 64 KB, and per-format size limits must all agree. ZIPs are inspected (entry count, size, compression ratio, unsafe paths) to tell a Gerber set from an archive.
3. The file moves to `objects/YYYY/MM/<uuid>` (server-generated key) and a `file.analyze` job is queued.
4. The worker forks a child process per file with a heap cap, a wall-clock timeout (default 90 s) and an environment containing **no secrets**. Analyzers: mesh (STL, OBJ, 3MF), OpenCASCADE (STEP, IGES), DXF, Gerber.
5. Results (metrics, issues, readiness) and previews (a compact binary mesh, 2D JSON, board SVGs for top and bottom) are stored. Previews are served with `Content-Security-Policy: sandbox`; originals are served as attachments with `nosniff` and `no-store`.

Format registry (`apps/api/src/files/registry.ts`): STL, OBJ, 3MF supported; STEP, IGES partial; DXF supported; Gerber ZIP supported; Gerber layer, Excellon, DWG, native CAD, PDF, images, office documents, spreadsheets, video, archives accepted for review. Readiness values: ready, ready with warnings, review recommended, unable to process.

---

## 15. AI-drafted DFM review (`apps/api/src/ai`, staff only)

- Off until `ANTHROPIC_API_KEY` is set. Model from `AI_MODEL`.
- Sends only the analyzers' measurements and warnings, part names and options, and the customer's technical answers and brief. **Never files, never contact details.**
- The reply is forced into a fixed findings schema and validated: each finding has a basis and a confidence, plus questions to ask the customer.
- Findings are only a draft. The engineer ticks the ones to keep; they become private draft findings in the engineer review, which the engineer edits and shares as usual. Nothing the model writes is acted on automatically.
- Five drafts per job per day. Each draft is stored with what was sent (`AiReview`).
- AI never sets or suggests a price.
- Before switching on in production: check the data-retention terms of the Anthropic account and mention the processing in the privacy policy.

**Not built:** a geometry worker (Python with OpenCascade) for draft angles, wall thickness, undercuts, holes, pockets and setups. Python was not installed on the development machine. It is allowed by the plan: internal, no network, called by the job queue; the Node API stays the only public entry point.

---

## 16. Data model (PostgreSQL through Prisma 7)

Schema: `apps/api/prisma/schema.prisma` (about 1,370 lines, 47 models). Conventions:

- UUID primary keys. Human references (`QR-2026-000123`, `Q-...`, `ORD-...`) come from an atomic counter.
- **Tenancy:** customer-owned rows carry `companyId` (or `guestId`). Every customer query is filtered by owner scope; anything outside returns 404.
- **Money:** `Decimal(14,2)` for totals, `Decimal(14,4)` for unit rates. Floats never hold money.
- **Versioning:** `PricingRuleVersion` and `QuoteVersion` are immutable once published or issued; revisions create new versions.
- JSONB only where the shape truly varies (pricing parameters, item configuration, file metrics, calculation snapshots, settings).
- `AuditLog` is append-only (grant the runtime role `INSERT, SELECT` only in production).
- Copies, not links, for anything an order must remember (delivery address, billing details, payment terms).

**Models by area**

- Accounts: `User` (kind CUSTOMER or STAFF, staff role, two-step fields), `EngineerProfile`, `Session`, `UserToken` (email verify, password reset, account setup, MFA challenge), `Guest`, `Company`, `CompanyMembership` (OWNER, ADMIN, BUYER, MEMBER), `Invitation`, `Address`, `Project`.
- Catalogue and pricing: `Service` (category, quoting mode), `PricingRuleVersion`, `Setting`, `ReferenceCounter`, `RateCard`, `CostEstimate`.
- Files: `FileAsset`, `FileAnalysis`, `ProcessingArtifact`.
- Queue: `Job`.
- CRM: `Lead`, `CrmActivity`.
- Requests and quotes: `QuoteRequest`, `QuoteRequestItem` (note, revision), `QuoteRequestFile`, `ReviewFinding`, `Quote` (kind INSTANT, PRELIMINARY_ESTIMATE, FIRM), `QuoteVersion`, `QuoteLineItem`, `QuoteApproval`, `AiReview`.
- Orders: `Order`, `OrderItem`, `OrderEvent`, `OrderDocument`, `Shipment`, `OrderSample`, `Payment`, `WebhookEvent`, `RepeatPart`.
- Tooling and suppliers: `Tool`, `ToolEvent`, `ToolPhoto`, `Supplier`.
- Support: `SupportThread`, `SupportMessage`.
- Audit: `AuditLog`.

**Status enums**

- Request: `DRAFT, NEW, FILES_PROCESSING, NEEDS_INFO, READY_FOR_INSTANT_QUOTE, UNDER_ENGINEERING_REVIEW, COSTING, APPROVAL_REQUIRED, QUOTE_SENT, NEGOTIATION, ACCEPTED, REJECTED, EXPIRED, CONVERTED, CANCELLED`
- Quote: `DRAFT, PENDING_APPROVAL, APPROVED, SENT, ACCEPTED, REJECTED, EXPIRED, WITHDRAWN, CONVERTED`
- Order: `CONFIRMED, ENGINEERING_REVIEW, PROCUREMENT, PRODUCTION_SCHEDULED, SAMPLE_APPROVAL, IN_PRODUCTION, QUALITY_INSPECTION, READY_TO_DISPATCH, SHIPPED, DELIVERED, COMPLETED, ON_HOLD, CANCELLED`
- Payment: `UNPAID, PARTIALLY_PAID, PAID, REFUNDED`; route `ONLINE, BANK_TRANSFER, PURCHASE_ORDER`
- Finding: severity `MUST_FIX, SUGGESTION`; status `OPEN, ANSWERED, RESOLVED, WAIVED`; reply `WILL_REVISE, KEEP_AS_IS, QUESTION`

**Key constraints:** `Order.quoteId` unique (one order per quote); `Payment.providerOrderId` and `providerPaymentId` unique; `WebhookEvent (provider, eventId)` unique; `Job.dedupeKey` unique; version numbers unique per service and per quote.

**Not modelled yet:** platform-generated invoices and credit notes, carrier events, purchase orders to suppliers, production jobs and inspections as separate records, notification preferences.

---

## 17. API (v1)

JSON in and out. Errors: `{ "error": { "code", "message", "details"? } }`; validation failures return `400 validation_failed` with field paths. Full reference: `docs/api.md`. Summary of the three slices:

**Client `/api/v1`**

- Auth: register, login, logout, me, verify-email, resend-verification, password-reset request and confirm, invitation lookup and accept.
- Catalogue and files: `GET /services`, `GET /services/:slug`, `GET /files/formats`, `POST /files`, `GET /files/:id`, `/content`, `/preview/:kind`, `DELETE /files/:id`.
- Requests: `POST /quote-requests`, list, get, `PATCH` (draft only), `/item-defaults`, `/price` (rate-limited), `/submit`, `/messages`, `/findings/:id/reply`, `/items/:id/revision`, `PUT /delivery`.
- Quotes: list, get (with checkout terms), PDF, `/accept`, `/request-changes`, `/reject`, `/handoff`.
- Orders: list, get, `/payments`, `/payments/verify`, `PATCH /delivery`, `/documents`, `/samples/:id/decision`.
- Workspace: `/home`, `/jobs`, `/projects`, `/parts`, `/repeat-parts` and `/repeat-parts/:id/order`, `/billing`, `/team`, `/team/invitations`, `/team/members/:id`, `/support/threads`, `/account` (profile, company, password, addresses), tools (molds).

**Staff `/api/v1/staff`** (each route needs a permission): auth and own two-step sign-in, dashboard, quote requests (read, manage, notes, messages), file content and previews (audited), leads and pipeline, quote builder (create, draft, issue, revise, PDF), approvals, orders (status, payments, documents, samples, shipments, terms, updates, production routing), findings (create, share, edit unshared, close), repeat parts, support inbox, customers and terms, owners, tools, suppliers, cost estimates, AI review, delivered price.

**Admin `/api/v1/admin`:** auth, pricing versions (create draft, edit, publish, archive), rates (upload, compare, publish, create rules), settings (commercial, approvals, payments, ownership, tooling, duties, security), audit logs, staff users (create, change, setup link, reset two-step).

Outside the slices: `GET /api/v1/health` and `POST /api/v1/payments/webhooks/razorpay` (HMAC-verified). `/api/v1/staff/pricing` is a 404 on purpose: pricing lives only in the admin slice.

---

## 18. Configuration (environment variables of the API)

Every value is validated at startup; the server refuses to boot with a missing or unsafe setting.

| Variable                                                            | Meaning                                                                                           |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `NODE_ENV`, `PORT`                                                  | Standard                                                                                          |
| `DATABASE_URL`, `TEST_DATABASE_URL`                                 | PostgreSQL; the test database must be a different one                                             |
| `CLIENT_APP_URL`, `STAFF_APP_URL`, `ADMIN_APP_URL`                  | The three apps' origins. Three different origins, none the marketing website, https in production |
| `WEBSITE_URL`                                                       | The marketing site, for outbound links only                                                       |
| `SESSION_SECRET`                                                    | 32+ random characters. Keys the token HMAC and seals two-step secrets                             |
| `TRUST_PROXY`                                                       | Number of reverse proxies in front                                                                |
| `STORAGE_DIR`, `MAX_UPLOAD_MB`                                      | Private file storage and upload cap (default 100 MB)                                              |
| `ANALYSIS_TIMEOUT_MS`, `ANALYSIS_MAX_MEMORY_MB`                     | Sandbox limits per file                                                                           |
| `ALLOW_DEMO_PRICING`                                                | Must be false in production                                                                       |
| `ALLOW_GUEST_QUOTES`                                                | Off by default (see section 20, decision 1)                                                       |
| `RUN_WORKER`                                                        | Run the worker inside the API process                                                             |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Online payment stays off until set                                                                |
| `ANTHROPIC_API_KEY`, `AI_MODEL`                                     | AI DFM drafts; off when empty                                                                     |
| `SMTP_URL`, `MAIL_FROM`, `STAFF_NOTIFY_EMAIL`                       | Email. Without SMTP, messages are written to the log                                              |
| `LOG_LEVEL`                                                         | Logging                                                                                           |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`                           | Seed script only: creates the first super administrator                                           |

Each front-end app has one setting: `PUBLIC_API_URL`.

**Local development:** Node 22.12+, PostgreSQL 15+. From the project root: `npm install`, `npm run db:start` (an isolated cluster on port 5433), copy `apps/api/.env.example` to `.env`, `npm run db:deploy -w @cadlete/api`, `npm run db:seed -w @cadlete/api`, then `npm run dev:api`, `dev:client`, `dev:staff`, `dev:admin` in four terminals. In development, emails (including confirm and reset links) appear in the API log.

---

## 19. Quality gates

All must pass before any work is called done:

```bash
npm run check:boundaries   # apps do not import each other or anything outside the project
npm run lint               # ESLint
npm run format:check       # Prettier
npm run typecheck          # tsc for the API and packages, astro check for the apps
npm test                   # 173 API tests against the test database (about 12 minutes on a slow disk)
```

Test files: `api`, `client-app`, `separation`, `pricing`, `analyzers`, `jobs`, `orders`, `fulfilment`, `review`, `repeat`, `team`, `support`, `staff-crm`, `ownership`, `tooling`, `rates`, `delivery`, `terms`, `suppliers`, `ai-review`, `weight`. Payments are tested against a fake provider; AI against a fake model.

Then open every changed screen in a browser at desktop width and at 390 px, and look at it.

**Gotchas already paid for**

1. Never run an app's `astro build` or `astro check` while its `astro dev` is running: the dev server then serves broken React chunks.
2. Each app's `package.json` lists `cookie` on purpose (Astro's build needs v2, Express needs v0.7); without it the build fails with "Named export 'parseCookie' not found".
3. CSS meant for DOM nodes a script creates after load must be global, not Astro-scoped.
4. The Docker Compose files have never been run. Test them before relying on them.
5. Rate limits are in memory: with more than one API instance, move them to a shared store.
6. `npm audit` reports high-severity findings inside the Prisma command-line tool only (used for migrations, not loaded by the running API).

---

## 20. What is not built, and decisions the owner still has to make

### Not built

- Invoices and GST documents generated by the platform (finance uploads them to the order today).
- Carrier tracking pulled from carriers.
- Two-step sign-in for customers; a QR code on the staff two-step setup screen (key and `otpauth://` link only).
- Moving an existing account into another company.
- German user interface.
- The Python geometry worker (section 15).
- Instant pricing for CNC, sheet metal, packaging and injection molding (they need validated cost models and real rates first).
- BOM matching for PCB assembly against a real supplier data source.
- Malware scanning of uploads; an OS-level container sandbox for file analysis; S3 storage driver.
- Content security policy headers on the three app hosts.

### Decisions for the owner (do not assume)

1. **Quote before login?** JLCPCB and PCB Power let a visitor upload and see a price before creating an account. Today every page of the client app sits behind sign-in. The API already supports a guest workspace that is claimed at sign-up (`ALLOW_GUEST_QUOTES`, off by default); it needs a public quote page and a security review to switch on. This is the biggest open product choice for a "JLCPCB-style" site.
2. **Public pages for the new website.** The platform has no marketing pages: no homepage, service pages, capability pages or pricing explainer. A standalone ordering site needs them. Decide which pages, and which content may be reused from cadletedesigns.com.
3. **Domain name** and whether it is a new brand name or a CADLETE sub-brand.
4. **Hosting** for the API, database, file storage and three static apps, on accounts the marketing website does not share.
5. **Real rates per service**, calibrated against 20 to 30 past jobs per service before publishing; and the margin-versus-discount and minimum-quantity conflicts in section 13.2.
6. **Tax treatment** (the GST value in the seed data is for finance to confirm) and **approval thresholds** (defaults are placeholders).
7. **Bank details** per currency and **live Razorpay keys**.
8. **Duty table** entries, checked and dated by finance.
9. **AI:** whether to switch on DFM drafts, with which Anthropic account, and the privacy policy wording.
10. Whether orders at or below published minimums are refused or routed to an engineer (today: routed).

### Before going live

Buy the domain at a registrar account separate from the marketing site's; host the API with managed PostgreSQL and a private volume; build the three apps with `PUBLIC_API_URL` and host them as three static sites; set the four URL variables on the API; require two-step sign-in for all staff; add content security policy headers; add malware scanning and the container sandbox; split database roles (migration and runtime; runtime without DDL); daily backups with a tested restore; define a file and lead retention period; enter and publish real rates and bank details; update the privacy policy; have someone outside the team test security (the platform has not been penetration tested).

---

## 21. Suggested order of work for the new website

1. **Stand it up.** Bring the code (Path A), install, start the database, run all the gates in section 19, sign in to the three apps locally. Fix nothing else until this is green.
2. **Decide the open questions** in section 20 with the owner, starting with 1, 2 and 3.
3. **Add the public front of the site** (a fourth Astro app or public routes in the client app): homepage, one page per service line with its instant-quote entry, how it works, capabilities, support, legal pages. No prices or lead times that the owner has not confirmed.
4. **Public instant quote** for the three instant services if the owner chooses quote-before-login, built on the existing guest workspace.
5. **Real rates:** import the filled sheet in the admin console, review, publish, generate and publish the rules. Calibrate against past jobs.
6. **Production hardening** from "Before going live".
7. **Deploy** to the new domain with separate accounts.
8. Then the "not built" list, in the order the owner chooses.

---

## 22. Instruction to give the new Claude session

> You are continuing the CADLETE ordering and costing platform described in the handoff document above. It will be a new, standalone website on its own domain, in the same category as PCB Power and JLCPCB, and fully separate from the marketing site cadletedesigns.com.
>
> The code folder is attached (or: is not available, so rebuild from the document). Follow the fixed rules in section 3 exactly: the mandatory stack, the three separate logins, our own design built around the job track, no invented rates or promises, prices decided by the server only.
>
> First: read the document and the code's `README.md` and `docs/`, get the project running locally, and run every check in section 19. Report what passes and what does not. Do not change any behaviour yet.
>
> Then ask me the open decisions in section 20 (start with quote-before-login, the public pages and the domain) before building anything new, and propose a short plan based on section 21.

---

## 23. Source documents inside the code folder

| File                             | Contents                                                                                 |
| -------------------------------- | ---------------------------------------------------------------------------------------- |
| `README.md`                      | Overview, local development, checks, going live, moving the folder to its own repository |
| `docs/architecture.md`           | Layout, separation rules, request pipeline, file sandbox, jobs, pricing, front ends      |
| `docs/product-specification.md`  | Goal, quoting modes, services, honesty rules, customer and staff experience              |
| `docs/client-app.md`             | Every customer screen and flow, the job track, weight, the full 3D view                  |
| `docs/quoting-sop.md`            | What each service asks and why, routing, staff steps, how to write a finding             |
| `docs/api.md`                    | Every route in the three slices                                                          |
| `docs/database.md`               | Conventions, entities, constraints, migrations                                           |
| `docs/security-threat-model.md`  | Assets, containment, threats and controls, residual risks                                |
| `docs/implementation-roadmap.md` | The 8 build steps and the 10 AI-assisted manufacturing items, with status                |
| `docs/rates/README.md`           | The rate sheet and how the platform uses it                                              |
| `docs/brand/`                    | The CADLETE Designs logo references                                                      |
