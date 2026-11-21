# Product specification: CADLETE quotation, order and client portal

## Goal

Turn a visitor into a qualified lead or a paying order with one simple journey:
**choose service → upload files → inspect part → configure → get price → approve → pay → track**.
Every submission also lands in CADLETE's CRM (leads + activity).

## One platform, three quoting modes

| Mode                         | When                                                                                                                                              | What the customer sees                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **Instant**                  | File analysed cleanly, all options valid, published (non-demo) rates exist, confidence at or above the threshold, order below the instant ceiling | A price they can approve, with validity date, quantity breaks and lead time         |
| **Preliminary estimate**     | The price can be computed but needs an engineer (units unconfirmed, file issues, thin features, above the instant ceiling, low confidence)        | A labelled range (± configurable %), never presented as binding. Cannot be accepted |
| **Engineer review / manual** | No reliable automatic price (open mesh, assemblies, bends, contradictions, no pricing data) or the service is review-only                         | Clear statement that an engineer prices it; the request goes to the queue           |

The mode is decided per request by the server (`src/pricing/engine.ts`), never by the browser.

## Services at launch

| Service                                                                                                                                  | Mode                                             | Priced from                 |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | --------------------------- |
| 3D printing (FDM, SLA, MJF)                                                                                                              | Instant                                          | STL, OBJ, 3MF, STEP, IGES   |
| Laser cutting                                                                                                                            | Instant                                          | DXF                         |
| PCB fabrication                                                                                                                          | Instant                                          | Gerber ZIP                  |
| CNC machining, sheet metal fabrication, injection molding & tooling, vacuum casting, die casting, PCB assembly, packaging                | Engineer review, with service-specific questions | Files + answers             |
| Box build, complete product development, mechanical & industrial design, PCB & electronics design, firmware & software, "something else" | Manual                                           | Description, optional files |

Not yet built: instant packaging configurator, CNC instant pricing, injection-molding estimates, 2D part builder, BOM matching. They need validated cost models and real rates first (see `implementation-roadmap.md`).

## Honesty rules (product decisions)

- **No invented rates.** The only rates in the repository are seeded demonstration values flagged `isDemo`. The server refuses them unless `ALLOW_DEMO_PRICING=true`, and refuses to start with that flag in production. Without real published rates, instant services fall back to engineer review automatically.
- **Labels are explicit**: "Instant quote", "Preliminary estimate", "Engineer quote", "Demonstration pricing". Shipping is never priced automatically; taxes only when the billing country has a configured rule.
- **No fake SLAs or countdowns.** The only time promise shown is the existing approved site copy ("We respond to every enquiry within 24 hours"). Production lead times come from the pricing rules.
- **Formats are only called "supported" when upload, parsing, preview and validation work** (`src/files/registry.ts`). STEP/IGES are "partial" (tessellated volume); DWG and native CAD are accepted for review only.
- **Geometry is never modified.** Analysis works on a measuring copy; the original file is stored untouched.

## Customer experience

- An account is needed before quoting: every page of the client app sits behind sign-in. Visitors who do not want an account use the quote request form on the marketing website instead. (The API can still hold a guest workspace; it is not offered in the app and will be switched off behind a setting.)
- Drafts are saved server-side and resume after a refresh.
- Approving a quote and paying require a confirmed email address.
- Client app screens: **Home** (your move, with CADLETE, start something new), **Jobs** (every request with its quotation and order on one track), **Projects**, **Parts** (repeat parts and the library), **Billing**, **Team**, **Support** (conversations), **Settings**, **New quote**, the job page (track, engineer review, quotation, parts, messages), **Confirm order** and the order page (track, sample sign-off, payment, shipments, documents). The full description is in `client-app.md`.
- New quote is four steps: Service (with optional stage guidance), Files, Details, Send. Each service line has its own intake with two to four required answers; optional blocks for tooling, finish, quality and delivery stay folded. The full intake is in `quoting-sop.md`.

## Staff experience (staff console and admin console)

- Queue with search, status and assignment filters; dashboard counts from real data.
- Request detail: viewers for every file, original downloads, requirement answers, the automatic pricing trace (cost lines, confidence, margin) for roles allowed to see costs, internal notes, customer messages, status and assignee.
- Quote builder: firm quotations and estimates with typed line items (part, tooling, engineering, discount, shipping ...), server-computed totals and margin, versioning and revisions, branded PDF.
- Approval policy: discount, margin, value, tooling and manual-override checks; nobody approves their own exception.
- Orders: status timeline (customer-visible or internal), offline payment recording, Razorpay online payments, documents, first-sample sign-off, shipments, per-order payment terms (finance), repeat prices (finance and admins).
- Engineer review on every request: findings shared with the customer, revised files, and a hold on firm quotations while a must-change point is open.
- Support inbox, lead pipeline and customer accounts.
- Admin console only (roles `ADMIN` and `SUPER_ADMIN`): versioned pricing rule sets per service with validation and an explicit "real rates" confirmation; tax, approval, payment-term and bank-detail settings; the audit log; staff accounts (super administrator only) and the two-step sign-in policy.

## Out of scope for this phase

Carrier tracking integration, invoices and GST documents generated by the platform, two-step sign-in for customer accounts, AI assistance, S3 storage driver, malware scanning, the second-locale (German) UI. Each is listed with its prerequisites in `implementation-roadmap.md`.
