# Quoting SOP

How a request moves from the client app to delivery, what we ask the customer for each service, who owns each step, and which system state reflects it.

Times marked **(confirm)** are working assumptions for the team. They are not shown to customers until the business confirms them. The one promise customers see is the approved line "We respond to every enquiry within 24 hours".

## 1. Principles behind the intake

These rules decide every question in the service forms (`apps/api/src/catalog/services.ts`).

1. **Never ask what the file already tells us.** Size, volume, surface area, number of bodies, board size and layer count are measured from the upload.
2. **Ask first for what decides the process and the tooling.** That is material, quantity now, quantity per year, and total quantity over the life of the product.
3. **Require only what an estimator cannot work without.** Each service has two to four required answers. Everything else is optional.
4. **Offer "Not sure" wherever an engineer can decide.** A wrong guess by the customer costs a revision round. "Not sure" costs nothing.
5. **One request, one service line.** A product that needs moulded parts, a PCB assembly and a box build is three requests in one project, each handled by the right specialist.
6. **The same closing questions on every request**, so customers learn them once: documents needed, date needed, target price, reference, NDA.
7. **Say what a number is.** Instant quote, preliminary estimate and engineer quote are labelled as such everywhere. Only an instant or confirmed quotation can be approved.

## 2. The customer's steps

| Step | Screen             | What the customer does                                                                                       | Time for a simple part |
| ---- | ------------------ | ------------------------------------------------------------------------------------------------------------ | ---------------------- |
| 0    | Sign-up (once)     | Name, company, country, email, password. Phone and postal code optional                                      | 1 minute               |
| 1    | New quote, Service | Optionally says where they are (prototype, low volume, production, design help), then picks one service line | 10 seconds             |
| 2    | Files              | Drags in models, drawings, BOMs. Files are analysed while they continue                                      | Upload time            |
| 3    | Details            | Checks each part, sets quantity, answers the essentials. Optional blocks stay folded                         | 1 to 2 minutes         |
| 4    | Send               | Reviews one summary screen and sends. No contact form: details come from the account                         | 10 seconds             |

A project can be chosen or created at any step from the bar at the top of the quote flow. Drafts are saved on the server after every change and can be reopened from Quotes.

## 3. What each service line asks

Required answers are **bold**. All other answers are optional. Part quantity is asked per part on the Details step; its label changes per service.

### Manufacturing

| Service                       | Essentials                                                                                                                           | Tooling                                                                                 | Finish and extras                            | Quality            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- | -------------------------------------------- | ------------------ |
| 3D printing (instant)         | Per part: process, **material**, colour, layer height, infill, finish, **units confirmed**                                           |                                                                                         |                                              | Closing questions  |
| Laser cutting (instant)       | Per part: **material**, **thickness**, finish                                                                                        |                                                                                         |                                              | Closing questions  |
| CNC machining                 | **Material**, threaded holes or inserts                                                                                              |                                                                                         | Surface finish, colour (if coated)           | Tightest tolerance |
| Sheet metal fabrication       | **Material**, thickness, operations                                                                                                  |                                                                                         | Finish, colour (if powder coated)            |                    |
| Injection molding and tooling | What is needed (new mould and parts, parts from an existing mould, mould only), **plastic**, **annual volume**, first order quantity | Tooling type, cavities, total parts over product life. Or details of the existing mould | Surface finish, colour, secondary operations |                    |
| Vacuum casting                | **Material**                                                                                                                         |                                                                                         | Finish, colour                               |                    |
| Die casting                   | **Alloy**, **annual volume**                                                                                                         | Total parts over product life                                                           | Post-machining, finish, colour               | Tightest tolerance |
| Product packaging             | **Box style**, **inner size**, **quantity**, material                                                                                |                                                                                         | Printing, inserts                            |                    |

### Electronics

| Service                   | Essentials                                                                                                                     | Finish and extras                      | Quality       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- | ------------- |
| PCB fabrication (instant) | Per board: layers, thickness, copper, surface finish, mask colour, quantity (read from the Gerbers, confirmed by the customer) |                                        |               |
| PCB assembly              | Who supplies bare boards, **components (turnkey, consigned, partial)**, **assembly sides**, technology                         | Firmware programming, box build needed | Testing level |
| Box build and assembly    | What is included, how ready the design is, first build quantity, annual volume                                                 |                                        |               |

### Design and engineering

| Service                          | Essentials                                                                          |
| -------------------------------- | ----------------------------------------------------------------------------------- |
| Complete product development     | **Where are you now**, disciplines needed                                           |
| Mechanical and industrial design | **Where are you now**, work needed, planned manufacturing process                   |
| PCB and electronics design       | **Where are you now**, work needed, controller, connectivity, power source, markets |
| Firmware and software            | **Where are you now**, work needed, hardware or platform                            |
| Something else                   | A description                                                                       |

### Closing questions

| Request type                  | Questions                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Manufacturing and electronics | Inspection needed (standard check, measured report on a sample, on every part, not sure), standards or approvals the parts must meet (free text, confirmed by the engineer), documents needed with the parts (certificate of conformance, material certificate, dimensional report, first article report, RoHS / REACH declaration), date needed, target price, customer reference or PO, NDA wanted |
| Design and engineering        | Target timeline, budget if any, customer reference or PO, NDA wanted                                                                                                                                                                                                                                                                                                                                 |

Why tooling questions are separate: a mould or die is a one-time cost that decides the price per part. Quoting it as its own line lets the customer compare a prototype tool with a production tool, and lets us quote "parts only" when the customer already owns a tool.

## 4. Stage guidance on the Service step

The customer can say where they are. Matching services are marked "Good fit" and listed first. Nothing is hidden.

| Stage       | Marked as a good fit                                                                                                         |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Prototype   | 3D printing, CNC machining, laser cutting, vacuum casting, PCB fabrication, PCB assembly                                     |
| Low volume  | CNC machining, sheet metal, vacuum casting, injection molding (bridge tooling), laser cutting, PCB fabrication, PCB assembly |
| Production  | Injection molding, die casting, sheet metal, CNC machining, PCB assembly, box build, packaging                               |
| Design help | The four design lines and "Something else"                                                                                   |

## 5. Routing after submission

The server decides the mode. The browser never does.

| Outcome              | When                                                                                                           | Request status             | Customer sees                                          | Owner                          |
| -------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------ | ------------------------------ |
| Instant quote        | Instant service, clean file, published real rates, confidence above threshold, value under the instant ceiling | `QUOTE_SENT`               | A price they can approve, with validity date           | System, then sales follows up  |
| Preliminary estimate | Price computable but an engineer must confirm (units not confirmed, file issues, thin features, large value)   | `UNDER_ENGINEERING_REVIEW` | A labelled range that cannot be approved               | Engineer                       |
| Engineer review      | Review-only service, or no reliable automatic price                                                            | `UNDER_ENGINEERING_REVIEW` | "An engineer is reviewing your files and requirements" | Engineer                       |
| Manual               | Box build, design lines, "Something else"                                                                      | `NEW`                      | "An engineer is reviewing your request"                | Sales, then the right engineer |

## 6. Staff steps

| #   | Step                                                                                                                                 | Owner                   | System state                                                  | Target (confirm) |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- | ------------------------------------------------------------- | ---------------- |
| 1   | Triage: open the request, assign an engineer, send the NDA if asked                                                                  | Sales                   | `NEW` or `UNDER_ENGINEERING_REVIEW`, assignee set             | Same working day |
| 2   | Manufacturability review: check files, answers and tolerances; decide process and tooling                                            | Engineer                | `UNDER_ENGINEERING_REVIEW`                                    | 1 working day    |
| 3   | Engineer review: raise findings (must change, or suggestion) and share them in one go. One message for anything else that is missing | Engineer                | `NEEDS_INFO` while a must-change point waits for the customer |                  |
| 4   | Costing: build the quotation with typed lines (part, tooling, engineering, inspection, shipping)                                     | Engineer                | `COSTING`, quote draft                                        |                  |
| 5   | Approval when policy requires it (discount, low margin, high value, tooling, manual override). Nobody approves their own exception   | Finance or admin        | `APPROVAL_REQUIRED`                                           | Same working day |
| 6   | Issue the quotation                                                                                                                  | Engineer                | `QUOTE_SENT`, branded PDF                                     |                  |
| 7   | Customer approves, asks for changes or declines                                                                                      | Customer                | `ACCEPTED` then `CONVERTED`, or `NEGOTIATION`, or `REJECTED`  |                  |
| 8   | Order confirmed; advance payment as per payment terms                                                                                | Finance                 | Order `CONFIRMED`, payment status                             |                  |
| 9   | Production, with timeline updates the customer can see                                                                               | Production              | Order statuses through `IN_PRODUCTION`                        |                  |
| 10  | First-sample sign-off: post a video link and photos; the customer approves (run scheduled) or asks for changes (another round)       | Production and customer | `SAMPLE_APPROVAL`, sample rounds                              |                  |
| 11  | Quality inspection and the documents the customer asked for                                                                          | Quality                 | `QUALITY_INSPECTION`                                          |                  |
| 12  | Dispatch: record each shipment (carrier, tracking number and link); mark it delivered                                                | Production              | `READY_TO_DISPATCH`, `SHIPPED`, `DELIVERED`                   |                  |
| 13  | Invoice and documents: upload the invoice, inspection reports and certificates to the order                                          | Finance and quality     | Order documents                                               |                  |
| 14  | Repeat price, when the customer will order again: agree quantity breaks, production time and validity                                | Finance or admin        | Repeat part                                                   |                  |

## 7. Rules that protect the customer and CADLETE

- A quotation states its validity date, lead time, assumptions and exclusions. Shipping is never priced automatically.
- Tooling and parts are separate lines on every tooling job.
- Internal cost and margin are visible only to roles with `pricing:view_costs`, and never to customers.
- Demonstration rates can never reach a customer in production. Real rates are entered and published in the admin console.
- A part quoted again from the parts library is priced at today's rates. The earlier price is shown for reference only. Only a repeat part, with a price list agreed by finance or an admin, has a standing price, and only until its validity date.
- A firm quotation is never issued while a shared must-change finding is open. Engineers close a finding as resolved (the design changed) or waived (acceptable as designed), with a note the customer sees.
- A customer may keep a design against a suggestion, never against a must-change point.
- Only owners, admins and buyers of a company account confirm orders. Members ask a buyer.
- The full run starts only after the customer approves the first sample, where a sample round applies.

## 8. Part weight

The platform shows each part's net weight (file volume times the material's typical density) to the customer and to staff. Use it as a starting point:

- **Shipping:** the job's net weight leaves out packaging. Add packaging before quoting freight.
- **Injection moulding:** the weight is one moulded part. Shot weight is the part weight times the cavities, plus the runner and sprue, which the platform does not include.
- **3D printing:** FDM weight follows the chosen infill; support material is not included.
- **Never quote it as a guaranteed weight.** Densities vary by grade and supplier (resins and TPE / TPU most), and STL files are assumed to be in millimetres unless the customer confirmed otherwise. Confirm against a weighed sample where weight matters to the customer.
- A material missing from the density table (`packages/shared/src/weight.ts`) shows "an engineer will confirm the weight". Add it there, with a published typical density, when a service gains a material.

## 9. Engineer review: how to write a finding

- **Title:** one line the customer reads first ("Rib too thin to fill").
- **Detail:** what is wrong, where on the part, and what would fix it ("The 0.4 mm rib on the inside wall will not fill in ABS. Make it at least 1 mm.").
- **Kind:** "must change" only when the part cannot be made, or made well, as drawn. Everything else is a suggestion.
- Write all findings for a job, then share them together. Shared findings cannot be edited; close one and raise a new one instead.
- Customer files are private to the customer's company and the staff working on the request. Staff downloads are written to the audit log.
