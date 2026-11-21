# Client app design

The customer-facing app (`apps/client`). This page describes what each screen is for and why it is built that way. The questions each service asks are in `quoting-sop.md`.

The structure takes its capabilities from platforms such as Protolabs and Xometry (account first, projects, a parts library, engineer feedback, purchase-order checkout, team accounts) but not their screens, names or flow. The organising idea is CADLETE's own: **the job track**.

## Who it is for

Engineers, founders and buyers who need parts made or a product designed. Most arrive with a file and a quantity. Some arrive with only an idea. Larger customers have several people on one account: engineers who prepare jobs and buyers who place orders.

## Design rules

1. **A few steps, not a long form.** A simple part goes from upload to "sent" in four steps and about two minutes.
2. **Service first.** The customer says what they need before anything else, and from then on sees only that service's questions.
3. **Ask once.** Name, company, country and phone are asked at sign-up and never again. A request has no contact form. Confirming an order is three short blocks, prefilled from the account.
4. **Required means required.** Two to four answers per service are mandatory. Everything else is optional and folded away.
5. **Always say whose move it is.** Every job is either the customer's move or with CADLETE, and every screen says which.
6. **What is waiting for you comes first.** The home page opens with the things only the customer can unblock.
7. **Honest numbers.** A price is labelled as an instant quote, a preliminary estimate or an engineer quote. Earlier prices are history, not offers; only a repeat part has a standing price.

## The job track

A **job** is one request together with the quotation and the order that grow out of it. It moves along seven stops:

```
Brief ── Engineer review ── Quotation ── Order ── Production ── Quality check ── Delivery
```

At every stop the job is in one pair of hands:

| Turn         | Meaning                                                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Your move    | The job waits for the customer: answer a question, revise a file, decide on a quotation, pay the advance, approve the first sample |
| With CADLETE | CADLETE is working on it                                                                                                           |
| Delivered    | Finished                                                                                                                           |
| Closed       | Ended without a delivery (declined, expired, cancelled)                                                                            |

The rule is one function, `trackOf` in `packages/shared/src/track.ts`. The API uses it to build lists and counters; the apps use it to draw the track. No screen maps a status to customer wording on its own.

## Screens

| Screen                                            | Address                             | Purpose                                                                                                                                                                               |
| ------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign up                                           | `/register/`                        | One form: title, first and last name, company, country, email, password with strength meter, phone, postal code. Only name, country, email and password are required                  |
| Join a team                                       | `/join/?token=`                     | Opened from an invitation email. The email is fixed; the person adds their name and a password and lands on the company's account                                                     |
| Sign in, forgot and reset password, confirm email | `/login/` and others                | Standard account screens                                                                                                                                                              |
| Home                                              | `/`                                 | Two lanes: **Your move** (each card with the button for that move) and **With CADLETE**. Above them: confirm your email, an unsent brief, support replies. Below: start something new |
| Jobs                                              | `/jobs/`                            | Every job on one list with its track. Views: all, your move, with CADLETE, unsent briefs, finished. Search by part, project, order reference or PO number                             |
| Projects                                          | `/projects/`, `/project/?id=`       | One project per product or job; a project page lists its jobs                                                                                                                         |
| New quote                                         | `/quotes/new/`                      | The four-step flow below                                                                                                                                                              |
| Job page (before the order)                       | `/request/?id=`                     | The track, the engineer's review, the quotation and its PDF, parts with viewers, messages with the engineer                                                                           |
| Confirm order                                     | `/confirm/?quote=`                  | Three blocks: where it goes, who is billed, how it is paid (online, bank transfer or purchase order). Nothing is charged on this page                                                 |
| Order page                                        | `/order/?id=`                       | The track, first-sample sign-off, amount due and how to pay, shipments with tracking, updates, delivery and billing details, documents (invoices, reports, the customer's PO), items  |
| Parts                                             | `/parts/`                           | **Repeat parts** (parts with an agreed price: type a quantity, order again, no quotation to wait for) and everything ever sent for a quotation, with "Quote again"                    |
| Billing                                           | `/billing/`                         | Ordered, paid, due now and balance (per currency); every order, payment, invoice and purchase order                                                                                   |
| Team                                              | `/team/`                            | People on the company account and their roles; invitations; leave the account                                                                                                         |
| Support                                           | `/support/`, `/support/thread/?id=` | Conversations about orders, invoices, delivery, quality or the account, each either your move or with CADLETE; contact details; common questions                                      |
| Settings                                          | `/settings/`                        | Profile, company and billing details, delivery addresses, password                                                                                                                    |

## The quote flow

```
 [Project bar: choose or create a project at any step]

 1 Service ──► 2 Files ──► 3 Parts ──► 4 Send ──► Job page
   │             │            │           │
   │             │            │           └ one summary screen, no contact form
   │             │            └ the parts sheet: every part in one table, several
   │             │              changed at once; then the service's own questions
   │             └ drag and drop; files are measured while the customer continues
   └ optional stage (prototype, low volume, production, design help) marks
     the services that usually fit; 16 service lines in three groups
```

- **Service.** Manufacturing (8 lines), Electronics (3), Design and engineering (5). The home page's "Make parts", "Build electronics" and "Design a product" open this step with that group first.
- **Parts sheet.** One row per part: status (measuring, ready, options needed, engineer will check), quantity, price each when there is an instant price. Tick several rows to set one quantity, copy one part's options and note to the others, or remove them. The same file can be listed twice for a second quantity, material or finish. Opening a row shows the viewer, the part's options and a note ("anything different for this part"). A checklist beside the price says what is still missing, so the button is never greyed out without a reason.
- **Send.** Shows the service, project, parts with their notes, answers and the contact the reply goes to, then what happens next. Nothing is ordered at this point.

## Engineer review

After a job is sent, the engineer can raise **findings**: things that **must change** before the part can be made, and **suggestions**. They are shared in one go and appear on the job page. For each point the customer can send a revised file (the part's revision goes up; the earlier file stays on record), keep the design (suggestions only), or ask about it. While a must-change point waits for the customer, the job is their move. A firm quotation is only issued once every must-change point is resolved or waived by the engineer.

## Delivery and import

On a sent job, **Delivery and import** asks where the parts go and how the customer imports them: delivery terms in plain words (to the door duty paid, to the door with the customer paying duty, to the Indian port, collected from CADLETE, or not sure), country, city and postal code, business or home address, and speed. For door delivery it asks the destination's import questions only: who is the importer of record, a continuous customs bond (United States), the import ID the country uses (EIN or CBP number, EORI, BN, ABN or UEN), VAT or GST registration, and the HS code if they know it. Everything but terms and country is optional, the answers show as a summary with a Change button, and the engineer prices delivery from them, so nobody asks again by email.

## Confirming an order and after

- **Who may confirm.** Owners, admins and buyers. A member sees "Ask a buyer to confirm": the team's buyers get an email and the quotation shows who asked and their note.
- **Payment.** Online (when the payment provider is connected), bank transfer (the bank details come from the admin settings and appear on the order page), or against a purchase order (number required, document optional). Finance can set the amount due before production for one order, for example credit terms.
- **First sample.** When CADLETE shows the first sample (a video and photos), the order becomes the customer's move. They approve it, which schedules the full run, or ask for changes, which hands it back to CADLETE for another sample.
- **Shipments.** Each shipment has a carrier, tracking number and link; the order moves to "on its way" and the customer gets an email.

## Repeat parts

When a part has been made, finance can agree a price list for ordering it again (quantity breaks, production time, a date the price runs to, conditions). It appears under **Repeat parts** on the Parts page. Ordering raises a ready quotation at that price, which the customer confirms like any other. A larger quantity never costs more per part; an expired agreement cannot be ordered and asks for an updated price.

## Teams

| Role   | Can do                                                                                       |
| ------ | -------------------------------------------------------------------------------------------- |
| Owner  | Everything, including the team, the company details and other owners                         |
| Admin  | Everything except making or changing owners                                                  |
| Buyer  | Confirms orders and pays; sees every job                                                     |
| Member | Starts and follows jobs, answers engineers, approves samples; asks a buyer to confirm orders |

Everyone on an account sees the company's jobs. Invitations go to people without a CADLETE account; the link confirms their email. A company always keeps one owner. Removing someone leaves them their own login with an empty personal account.

## Part weight

Every part made by 3D printing, laser cutting, CNC machining, sheet metal, injection moulding, vacuum casting or die casting shows its weight: the volume measured from the file times the density of the chosen material. It is used for shipping estimates, the shot weight of a moulded part and the plastic a print uses.

- **Where:** in the parts sheet (each row and the job's net total), on the part's detail card, on the send step, on the job page and in the staff console. All of them call one function, `weighPart` in `packages/shared/src/weight.ts`, so the numbers always agree.
- **Per part and for the quantity**, with the material and density it assumes, and what it leaves out (supports, runner and sprue, overflows, machining stock, packaging).
- **Compare materials:** the same part in every material the service offers. Before a material is chosen, the card asks for one and opens the comparison, so the customer can choose with the weight in view.
- **3D printing:** FDM prints are weighed at the chosen infill (walls plus infill), with the solid weight alongside. Densities and infill come from the published 3D printing options.
- **Flat files (DXF):** the outline's area times the sheet thickness.
- **Honest limits:** densities are typical published values (resins and TPE / TPU are marked as varying by grade); STL and OBJ files are read as millimetres unless the customer confirms other units; an open model has no volume, so no weight. Electronics, packaging and design work are not weighed.

## Full 3D view

Every 3D preview has a **Full 3D view** button (parts sheet, job page, staff console). It opens the file over the whole window:

- **Model tree** (left): the file and each of its parts by name. Click to select, the eye to hide, "Show all" to bring hidden parts back. A search box appears for files with many parts.
- **The model** (middle): orbit, standard views, fit, wireframe, point-to-point measuring, and an **Explode** slider that pulls the parts apart from the middle of the assembly (nested parts come out too; the floor follows the lowest part). Clicking a part on the model selects it.
- **Part information** (right): for the whole file, the format, units, size, volume, surface area, parts, bodies, triangles, closed or not, the file-check notes and the weight card; for a selected part, its own size, volume, surface area, triangles, share of the model, weight and colour, with "Show only this part".
- **Colours** (left, under the tree): drag a swatch onto a part on the model or onto a row of the tree; drop on the background to colour the selected part, or the whole model when nothing is selected. Clicking a swatch does the same for keyboard and touch users. Metal swatches render metallic and "Clear" renders see-through. Colours are a viewing aid, remembered in that browser for that file; the uploaded file is never changed.
- **Full screen** in the top bar; Escape closes the view.

On phones the model sits on top with "Details" and "Parts and colours" tabs underneath.

## Sign-in screens

All three apps use one split layout: the CADLETE Designs brand panel on the left (logo lockup, approved copy, the job track, trust facts) and the form on the right; on phones only the form shows, under the light logo. The lockup is `BrandLogo` in `packages/ui/src/brand.tsx`; VJ's reference artwork is in `docs/brand/`.

## Not built yet

Invoices generated by the platform itself (finance uploads them to the order today), shipment tracking pulled from carriers, a German user interface, and moving an existing account between companies (CADLETE does it by hand on request).
