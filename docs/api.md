# API reference (v1)

JSON in and out. Errors: `{ "error": { "code", "message", "details"? } }`; validation failures return `400 validation_failed` with field paths.

The API has **three slices**, one per app. A slice only accepts browser requests from its own app's origin, only reads its own session cookie, and ends in its own 404.

| Slice  | Base path       | App (allowed origin) | Session cookie   | Who can sign in        |
| ------ | --------------- | -------------------- | ---------------- | ---------------------- |
| Client | `/api/v1`       | `CLIENT_APP_URL`     | `cad_client_sid` | Customers              |
| Staff  | `/api/v1/staff` | `STAFF_APP_URL`      | `cad_staff_sid`  | Any staff role         |
| Admin  | `/api/v1/admin` | `ADMIN_APP_URL`      | `cad_admin_sid`  | `ADMIN`, `SUPER_ADMIN` |

Rules that apply to every slice:

- A request with an `Origin` header from any other origin gets `403 origin_not_allowed`. Reads without an `Origin` are checked against the `Referer` when the browser sends one.
- **Every state-changing request** (POST/PUT/PATCH/DELETE) must also send `X-Requested-With: cadlete-portal`, or it gets `403 csrf_failed`.
- Cookies are host-only, `HttpOnly`, `SameSite=Strict`, `Secure` in production, and carry the `__Host-` prefix in production (`__Host-cad_client_sid`, and so on). The client slice also uses `cad_gid` for the guest workspace.

Two endpoints sit outside the slices: `GET /api/v1/health` (monitoring, no data) and `POST /api/v1/payments/webhooks/razorpay` (Razorpay, HMAC-verified).

Access levels: **public**, **owner** (signed-in company member or the guest workspace that created the record; anything else is 404), **user** (signed-in customer), **staff:<permission>**.

## Client slice: `/api/v1`

### Auth

| Method | Path                           | Access | Notes                                                                                                        |
| ------ | ------------------------------ | ------ | ------------------------------------------------------------------------------------------------------------ |
| POST   | `/auth/register`               | public | Creates user + company, starts a client session, claims the guest workspace, emails a verification link      |
| POST   | `/auth/login`                  | public | Customers only. Lockout after 8 failures (15 min). Staff credentials get the same answer as an unknown email |
| POST   | `/auth/logout`                 | any    | Revokes this app's session only                                                                              |
| GET    | `/auth/me`                     | any    | `{ authenticated, user: { id, name, email, emailVerified }, companies }`                                     |
| POST   | `/auth/verify-email`           | public | Single-use token                                                                                             |
| POST   | `/auth/resend-verification`    | user   |                                                                                                              |
| POST   | `/auth/password-reset/request` | public | Always 200. The emailed link opens the client app                                                            |
| POST   | `/auth/password-reset/confirm` | public | Revokes all of the account's sessions                                                                        |

### Catalogue and files

| Method | Path                       | Access                           | Notes                                                                                                      |
| ------ | -------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| GET    | `/services`                | public                           | Services, default mode, `instantAvailable`                                                                 |
| GET    | `/services/:slug`          | public                           | Accepted formats (with size limits), requirement questions, configurator options (never costs), lead times |
| GET    | `/files/formats`           | public                           | Format registry                                                                                            |
| POST   | `/files`                   | public (creates guest workspace) | multipart field `file`; 415 unsupported / content mismatch, 413 too large, 422 unsafe archive              |
| GET    | `/files/:id`               | owner                            | Status, analysis metrics and issues, preview kinds                                                         |
| GET    | `/files/:id/content`       | owner                            | Original file, `attachment`, `no-store`                                                                    |
| GET    | `/files/:id/preview/:kind` | owner                            | `mesh`, `drawing2d`, `pcb-top`, `pcb-bottom`                                                               |
| DELETE | `/files/:id`               | owner                            | Not allowed once part of a submitted request                                                               |

The client app requires an account before quoting, so in practice every upload belongs to a company. The guest workspace is still supported by the API and will be switched off behind a setting in the next step.

### Quote requests and quotes

| Method | Path                                                | Access               | Notes                                                                                             |
| ------ | --------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------- |
| POST   | `/quote-requests`                                   | public               | `{ serviceSlug, source?, attribution? }` creates a draft                                          |
| GET    | `/quote-requests`                                   | owner                |                                                                                                   |
| GET    | `/quote-requests/:id`                               | owner                | Items, files, issued quotes only, customer-visible messages                                       |
| PATCH  | `/quote-requests/:id`                               | owner                | Draft only: items, attachments, options, description                                              |
| GET    | `/quote-requests/:id/item-defaults?fileId=`         | owner                | Configurator defaults from the file analysis                                                      |
| POST   | `/quote-requests/:id/price`                         | owner, rate-limited  | `files_processing` / `review_only` / `priced` outcome (no costs)                                  |
| POST   | `/quote-requests/:id/submit`                        | owner                | Contact + consent; creates lead, quote (instant/estimate), emails; 409 while files are processing |
| POST   | `/quote-requests/:id/messages`                      | owner                | Customer message                                                                                  |
| GET    | `/quotes`, `/quotes/:id`                            | owner                | Latest issued version only                                                                        |
| GET    | `/quotes/:id/pdf`                                   | owner                | Branded PDF                                                                                       |
| POST   | `/quotes/:id/accept`                                | user, verified email | Creates the order (idempotent); preliminary estimates and expired quotes are refused              |
| POST   | `/quotes/:id/request-changes`, `/quotes/:id/reject` | owner                |                                                                                                   |

### Orders and payments

| Method | Path                          | Access               | Notes                                                                                      |
| ------ | ----------------------------- | -------------------- | ------------------------------------------------------------------------------------------ |
| GET    | `/orders`, `/orders/:id`      | user (own companies) | Customer-visible timeline only                                                             |
| POST   | `/orders/:id/payments`        | user                 | Creates/reuses a Razorpay order for the amount due; 503 when payments are not configured   |
| POST   | `/orders/:id/payments/verify` | user                 | Checks the signature, then re-fetches the payment from Razorpay before marking it captured |

### Home, projects, parts and account (signed-in customers)

Every route below needs a customer session and only ever returns the caller's own company's data. Anything belonging to another company is a 404.

| Method              | Path                                                                     | Notes                                                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET                 | `/home`                                                                  | The home board: `yourMove` and `withCadlete` job rows (each with its track), the latest unsent brief, support threads waiting for the customer, `counts` and whether the email still needs confirming |
| GET                 | `/jobs?view=all\|you\|cadlete\|draft\|finished&projectId=&search=&page=` | Every job (a request with its quotation and order) with its track; `counts` per view. Search covers part names, project, order reference and PO number                                                |
| GET                 | `/projects?status=active\|archived\|all`                                 | Projects with request, ready-quote and order counts                                                                                                                                                   |
| POST                | `/projects`                                                              | `{ name, description?, customerReference? }`                                                                                                                                                          |
| GET                 | `/projects/:id`                                                          | The project with its requests and orders                                                                                                                                                              |
| PATCH               | `/projects/:id`                                                          | Rename, edit notes or reference, archive or restore (`status`)                                                                                                                                        |
| GET                 | `/parts?search=&page=`                                                   | Parts library: every line of a submitted request, with its file, size and last quoted price. Drafts are not listed                                                                                    |
| GET                 | `/account`                                                               | Profile, company, role and saved addresses                                                                                                                                                            |
| PATCH               | `/account/profile`                                                       | `{ title?, name, phone? }`                                                                                                                                                                            |
| PATCH               | `/account/company`                                                       | Company owner or admin only. Naming the company turns a personal workspace into a company account                                                                                                     |
| POST                | `/account/password`                                                      | `{ currentPassword, newPassword }`. Ends every other session of the account                                                                                                                           |
| POST, PATCH, DELETE | `/account/addresses`, `/account/addresses/:id`                           | Company owner or admin only. Exactly one address is the default                                                                                                                                       |

### Engineer review, confirming, after the order (signed-in customers)

| Method        | Path                                                          | Notes                                                                                                                                                                                                                                                                                 |
| ------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST          | `/quote-requests/:id/findings/:findingId/reply`               | `{ reply: 'WILL_REVISE' \| 'KEEP_AS_IS' \| 'QUESTION', note? }` (a question needs a note). `KEEP_AS_IS` is refused for a must-change finding                                                                                                                                          |
| POST          | `/quote-requests/:id/items/:itemId/revision`                  | `{ fileId }`, only while a review point on that part is open. Swaps the part's file, raises its revision, keeps the earlier file as a `superseded` attachment and hands the review back to the engineer                                                                               |
| GET           | `/quotes/:id`                                                 | Now also returns `checkout`: whether online payment is on, the advance percentage, the terms note and the amount due now                                                                                                                                                              |
| POST          | `/quotes/:id/accept`                                          | Takes `acceptTerms`, `shippingAddressId` (or a typed `shippingAddress`), `deliveryNote`, `billing`, `paymentRoute` (`ONLINE`, `BANK_TRANSFER`, `PURCHASE_ORDER`), `poNumber` (required for a PO) and `poFileId`. Owners, admins and buyers only (`403 role_cannot_order` for members) |
| POST          | `/quotes/:id/handoff`                                         | A member asks the company's buyers to confirm: `{ note? }`. Emails every owner, admin and buyer                                                                                                                                                                                       |
| GET           | `/orders/:id`                                                 | Now also returns the job's track, documents, samples, shipments, whether delivery details can still change, and the bank details from the payment settings                                                                                                                            |
| PATCH         | `/orders/:id/delivery`                                        | Change the address, billing or delivery note before production starts                                                                                                                                                                                                                 |
| POST          | `/orders/:id/documents`                                       | Attach the customer's purchase order: `{ fileId, title? }`                                                                                                                                                                                                                            |
| POST          | `/orders/:id/samples/:sampleId/decision`                      | `{ decision: 'approve' \| 'changes', note? }`. A note is required for changes                                                                                                                                                                                                         |
| GET           | `/billing`                                                    | Totals per currency, every order with its payments, and every visible document                                                                                                                                                                                                        |
| GET           | `/repeat-parts`                                               | The company's repeat parts with their price breaks                                                                                                                                                                                                                                    |
| POST          | `/repeat-parts/:id/order`                                     | `{ quantity, projectId? }`. Creates a ready quotation at the agreed price; refused after the agreement expires                                                                                                                                                                        |
| GET           | `/team`                                                       | Members with roles, open invitations, and what the caller may do                                                                                                                                                                                                                      |
| POST, DELETE  | `/team/invitations`, `/team/invitations/:id`                  | Owners and admins. `{ email, name?, role }` (role defaults to member); an email that already has an account is refused                                                                                                                                                                |
| PATCH, DELETE | `/team/members/:userId`                                       | Change a role or remove someone (owners and admins; only owners touch owners; the last owner cannot leave)                                                                                                                                                                            |
| GET, POST     | `/support/threads`                                            | List the company's conversations; start one: `{ topic, subject, body, quoteRequestId?, orderId?, fileIds? }`                                                                                                                                                                          |
| GET           | `/support/threads/:id`                                        | The conversation without staff-only notes                                                                                                                                                                                                                                             |
| POST          | `/support/threads/:id/messages`, `/support/threads/:id/close` | Reply (with files) or close                                                                                                                                                                                                                                                           |

Auth additions on the client slice: `POST /auth/invitation/lookup` and `POST /auth/invitation/accept` (`{ token, firstName, lastName, password }`, creates the account with its email confirmed and signs in). `GET /auth/me` lists each company with the caller's role.

Changes to the earlier customer routes:

- `POST /auth/register` accepts `title`, `firstName`, `lastName`, `companyName`, `country`, `phone`, `postalCode` (or `name` alone) and records when the privacy policy was accepted.
- `POST /files` and `POST /quote-requests` need an account unless `ALLOW_GUEST_QUOTES=true` (off by default).
- `POST /quote-requests` also takes `projectId` and `copyItemId` (start from a part in the caller's library: same file and options, same service only).
- `PATCH /quote-requests/:id` also takes `projectId` (or `null`) to move a draft.
- `GET /quote-requests?status=draft|review|quoted|ordered|closed&projectId=&search=&page=` returns `{ total, page, pageSize, requests }`, each row with its project and latest issued quotation.
- `POST /quote-requests/:id/submit` needs no `contact` and no `consent` from a signed-in customer: contact details come from the account, and its email address always wins. Guests (when enabled) must send both.
- `GET /quote-requests/:id` (client) and `GET /quote-requests/:id` (staff) give each item a `weight` (per part and for its quantity, material, density, notes, and the same part in every material the service offers; or `ok: false` with the reason) and the request a `weight` with the job's net total. `null` for services whose parts are not weighed. The rule is `weighPart` in `packages/shared/src/weight.ts`.
- The 3D printing options list each material's `densityGPerCm3` and each infill's `solidFraction` (how much of the part is plastic), so the part weight follows the same model as the price.
- `GET /services/:slug` returns `quantityLabel`, and each requirement can carry `section`, `placeholder`, `showIf`, `hideIf` and the `date` type. Answers to hidden questions are ignored, not rejected.
- `GET /orders` rows include the request, service and project behind each order.

## Staff slice: `/api/v1/staff`

| Method           | Path                                                                                                | Permission                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| POST             | `/auth/login`, `/auth/logout`, `/auth/password-reset/request`, `/auth/password-reset/confirm`       | staff accounts only; no sign-up                                             |
| GET              | `/auth/me`                                                                                          | `{ authenticated, user: { id, name, email, staffRole, permissions } }`      |
| GET              | `/dashboard`, `/staff`                                                                              | requests:read                                                               |
| GET              | `/quote-requests`, `/quote-requests/:id`                                                            | requests:read (costs only with pricing:view_costs)                          |
| PATCH            | `/quote-requests/:id`                                                                               | requests:manage                                                             |
| POST             | `/quote-requests/:id/notes`, `/quote-requests/:id/messages`                                         | requests:manage                                                             |
| GET              | `/files/:id/content`, `/files/:id/preview/:kind`                                                    | files:read_any (downloads are audited)                                      |
| GET, PATCH       | `/leads`, `/leads/:id`                                                                              | leads:manage                                                                |
| POST             | `/quote-requests/:id/quotes`                                                                        | quotes:build                                                                |
| GET              | `/quotes/:id`, `/quotes/:id/pdf`                                                                    | requests:read                                                               |
| PUT              | `/quotes/:id/draft`                                                                                 | quotes:build (unit costs only with pricing:view_costs)                      |
| POST             | `/quotes/:id/issue`, `/quotes/:id/revise`                                                           | quotes:build                                                                |
| GET, POST        | `/approvals`, `/approvals/:id/decide`                                                               | quotes:approve (no self-approval)                                           |
| GET              | `/orders`, `/orders/:id`                                                                            | orders:read                                                                 |
| PATCH            | `/orders/:id/status`                                                                                | orders:manage                                                               |
| POST             | `/orders/:id/payments`                                                                              | payments:record                                                             |
| GET, POST        | `/quote-requests/:id/findings`, `/quote-requests/:id/findings/share`                                | requests:read / requests:manage                                             |
| PATCH, DELETE    | `/findings/:id` (unshared only), `POST /findings/:id/close` (`RESOLVED` or `WAIVED`, with a note)   | requests:manage                                                             |
| POST             | `/files` (multipart, field `orderId`)                                                               | orders:manage. The file belongs to that order's customer company            |
| POST, DELETE     | `/orders/:id/documents`, `/documents/:id`                                                           | orders:manage                                                               |
| POST             | `/orders/:id/samples`                                                                               | orders:manage. Moves the order to `SAMPLE_APPROVAL` and emails the customer |
| POST, PATCH      | `/orders/:id/shipments`, `/shipments/:id` (mark delivered)                                          | orders:manage                                                               |
| PATCH            | `/orders/:id/terms`                                                                                 | payments:record. Amount due before production for this order, with a note   |
| GET, POST, PATCH | `/repeat-parts`, `/repeat-parts/:id`                                                                | requests:read / quotes:approve                                              |
| GET              | `/support`, `/support/:id`                                                                          | requests:read. Inbox filtered by status, topic and owner                    |
| POST, PATCH      | `/support/:id/messages` (`internal: true` for a staff note), `/support/:id` (owner, status)         | requests:manage                                                             |
| GET              | `/pipeline`, `/leads/:id`; POST `/leads/:id/notes`                                                  | leads:manage                                                                |
| GET              | `/customers`, `/customers/:id`                                                                      | requests:read                                                               |
| POST             | `/auth/login/mfa`; GET `/auth/mfa`; POST `/auth/mfa/setup`, `/auth/mfa/enable`, `/auth/mfa/disable` | the signed-in person's own two-step sign-in                                 |

`POST /auth/login` on the staff and admin slices returns `{ ok: true }` or a challenge: `{ mfa: 'code' \| 'setup', challenge }`. The challenge is a single-use token that lasts 10 minutes; `/auth/login/mfa` with `{ challenge, code }` starts the session. The code field also takes a recovery code. A setup challenge carries the secret and an `otpauth://` link; its first correct code finishes setup and returns ten recovery codes.

Pricing rules and settings are not part of this slice: `/api/v1/staff/pricing` is a 404.

## Admin slice: `/api/v1/admin`

| Method   | Path                                                                                          | Permission                                                                                        |
| -------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| POST     | `/auth/login`, `/auth/logout`, `/auth/password-reset/request`, `/auth/password-reset/confirm` | `ADMIN` and `SUPER_ADMIN` accounts only                                                           |
| GET      | `/auth/me`                                                                                    | as in the staff slice                                                                             |
| GET      | `/pricing`, `/pricing/:slug/versions/:id`                                                     | pricing:read                                                                                      |
| POST     | `/pricing/:slug/versions`                                                                     | pricing:manage (new draft from an existing version)                                               |
| PUT      | `/pricing/:slug/versions/:id`                                                                 | pricing:manage (drafts only)                                                                      |
| POST     | `/pricing/:slug/versions/:id/publish`, `/archive`                                             | pricing:manage (publishing demo data in production needs `confirmRealRates`)                      |
| GET, PUT | `/settings/commercial`, `/settings/approvals`, `/settings/payments`                           | pricing:read / pricing:manage                                                                     |
| GET      | `/audit-logs?entityType=&entityId=&page=`                                                     | audit:read. Returns `{ total, page, pageSize, logs }`, each entry with the actor's name and email |
| GET      | `/staff-users`                                                                                | audit:read                                                                                        |
| POST     | `/staff-users`                                                                                | users:manage. `{ name, email, role }`; emails a 72-hour link to choose a password                 |
| PATCH    | `/staff-users/:id`                                                                            | users:manage. Role or `isActive`; never your own account; one super administrator always stays    |
| POST     | `/staff-users/:id/setup-link`, `/staff-users/:id/reset-mfa`                                   | users:manage                                                                                      |
| GET, PUT | `/settings/security`                                                                          | audit:read / users:manage. `{ requireStaffMfa }`                                                  |

`/settings/payments` also holds `bankDetails`, shown to customers who pay by bank transfer.

Role → permission matrix: `apps/api/src/auth/rbac.ts`. The permission names are shared with the apps from `packages/shared/src/permissions.ts`.
