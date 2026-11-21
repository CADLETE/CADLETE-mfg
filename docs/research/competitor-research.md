# Competitor research: on-demand manufacturing ordering sites

Researched 21 November 2026 for CADLETE Mfg. This covers patterns and ideas only. All findings are paraphrased. Nothing here should be copied as screens, names, slogans or copy.

## How this was gathered and what could not be fetched

- Pages were read as text through an automated fetcher. Text extraction shows structure, fields and labels but not visuals (colours, imagery, spacing). Visual claims below are marked "verify visually" where they come from memory, not from a fetched page.
- **Not fetched (HTTP 403, refused automated access):**
  - `https://www.mfg.com/`. Its findings come only from web-search results (press coverage dated 2006–2019 and Wikipedia). Its current homepage, RFQ form and buyer dashboard were **not** observed.
  - `https://xometry.sg/cnc-machining/`. A site-restricted search returned no xometry.sg pages. Xometry findings come from xometry.com and its help centre. Singapore-specific currency, pricing or layout was **not** observed.
- **Partly observed:** quote pages that build their forms with JavaScript (JLCCNC CNC quote, JLC3DP 3D-printing quote) returned only static labels, so their option fields could not be listed. MakerVerse's `/capabilities/cnc-machining/` page was an empty stub. Its `/cnc` page was used instead.
- **Login walls:** no account was created anywhere. Portal features come from public help-centre articles, FAQs and product-update posts, not from logged-in screens.
- Competitor counts and certifications are mentioned only to show which _kinds_ of trust signal they use. None of them apply to CADLETE.

---

## 1. JLCPCB (jlcpcb.com, cart.jlcpcb.com/quote)

**Homepage, top to bottom**

1. Utility bar: notice banner, coupon link, country / language / currency / ship-to selectors.
2. Main nav with Order Now and Sign in.
3. Rotating promo carousel (seasonal sale, new product lines, first-order discounts).
4. **Compact spec-only quote bar**: layer count, width × length (mm), quantity, then a quote button. No upload needed at this point.
5. Four short value points (speed, quality, shipping, support).
6. Product catalogue cards (FR-4, flex, metal core, high-frequency, assembly, stencil, layout, 3D printing, CNC, parts). Each card shows a starting price, build time, a quote button and a details link.
7. Four-step "how ordering works" strip.
8. Scale statistics (orders, factory area, countries).
9. Reviews (links to a full reviews page).
10. Three named customer brands with short descriptions.
11. News, FAQ answers (materials, pricing, lead time, Gerber prep) and blog cards.
12. Privacy/security badge strip, then footer (contacts, sister brands, social).
13. Floating coupon and chat buttons. On mobile, a bottom tab bar (Home, Cart, Files, Messages, Account).

**Navigation**

- Dropdowns with small icons: PCB, PCBA, Mechanical, Tools, Capabilities, Contact, Support, About.
- Electronics and mechanical services are split. Mechanical items jump to sister-brand sites (JLCCNC, JLC3DP).

**Quote page**

- Above the fold: a row of product-type tiles (standard PCB, advanced PCB, stencil, flex heater, 3D printing, CNC, layout, sheet metal) and an "add Gerber" upload button (zip/rar, up to 100 MB).
- Options are visible **before upload**, in order:
  - base material shown as picture cards (FR-4, flex, aluminium, copper core, Rogers, PTFE)
  - layers
  - width × length with a mm/inch toggle
  - quantity dropdown, with a custom-quantity option
  - product type (industrial/consumer, aerospace, medical; the last two add mandatory test options)
  - number of designs and delivery format (single, panel by customer, panel by maker)
  - thickness, solder-mask colour (with turnaround notes), silkscreen, surface finish (OSP / HASL / ENIG)
  - an expandable "high-spec" block: copper weight, gold fingers, via options, marking, electrical test, castellated holes, remarks
- PCB assembly and stencil sections sit on the same page.
- Beside the price: a charge-details panel explaining build time and a payment-time cutoff, a shipping estimator (choose destination first, weight shown), a coupon area, and Save to cart. The help centre says expedited build-time tiers appear once the board's basic parameters are set. The exact tier list was not visible in the fetched text.
- **Price before account:** JLCPCB's marketing says quoting needs no sign-up. Its ordering guide requires login to order. This was not verified in a live browser.

**Service page template.** Not studied separately. The homepage cards and the quote page carry most of the information.

**Portal (from help articles)**

- Order History list with separate _file review status_ and _order status_ columns.
- Order Details: logistics and delivery address, with downloadable invoices and sales contracts.
- Real-time "production progress" view once production starts.
- Shipment tracking on site, plus email with the tracking number.
- File manager, message centre, coupon centre and cart.
- Unpaid orders auto-cancel after three days.
- Engineers review files and contact the customer when something needs clarifying.

**Trust signals.** Information-security and payment-security certifications with a details page, large scale counts, a stated quality rate, three named brand customers, a reviews page and a security page.

**Free tools**

- Online Gerber viewer: layer rendering (copper, mask, paste, silk, drills), zoom, measure, with a button straight into the quote page.
- Browser-based DFM viewer.
- Impedance calculator and flex-stiffener calculator.
- Interactive 3D board/assembly preview.
- Free EDA tool and an open-hardware community (ecosystem play).

**Distinctive for first-timers**

- You can price a board from three numbers before you have a file.
- Material picture cards explain each option in one line.
- Help text sits right next to each option (for example, odd layer counts round up).

## 2. JLCCNC (jlccnc.com and quote page)

**Homepage, top to bottom.** Notice/coupon bar, header (Services mega menu, Order Now, About, monthly special, search, cart), promo carousel, service cards (milling, turning, EDM, sheet metal, then 3D printing, mechanical parts, PCB, each with features, a starting price, build time and Quote button), a three-step process (quote, in-house production, delivery), factory stats, reviews, a **parts gallery by material** with a quote button, news/FAQ/blog, privacy badges, footer.

**Navigation.** One Services mega menu grouped as CNC (with a sub-list of materials linking to material guides), Sheet Metal, Capabilities, Mechanical, Electronics and More/tools. Thumbnails sit beside CNC sub-items. The Contact menu lists live chat, email and WhatsApp with their support hours.

**Quote page**

- Product tiles row, then upload area (STEP/STP, DWG, DXF, PDF, zip/rar, under 100 MB), a confidentiality note and a warning about weapons and export-controlled parts.
- Option fields load by script and were not captured. The FAQ says material, quantity, finish and tolerance are chosen after upload.
- The price area shows "Total Price" empty. The fetched page says the order is submitted and then quoted manually within a stated number of business hours. **So, at least in the fetched text, CNC pricing here is a reviewed quote, not instant.**
- Coupon area and Save to cart. Sign-in is mentioned only for file history.

**Sheet-metal service page template**

1. Hero with quote CTA.
2. Process stages (cut, form, assemble, finish).
3. Material cards (each with traits, finishes and fastest lead time).
4. Standard thickness list.
5. Finishes list.
6. Two-column capability table (Feature / Description: max size, general, cut and bend tolerances, bend angle, lead time).
7. Design rules folded into FAQs (U-bend widths, min hole vs thickness, artwork rules for marking/silkscreen).
8. Closing CTA.

**Portal.** The help article mirrors JLCPCB: order history with a file-review column and an order-status column, order details, production progress, email and on-site tracking. The nav also has a file manager and a message centre.

**Trust signals.** Quality and information-security certifications, scale counts, reviews, secure-upload note.

**Free tools.** Online 3D viewer, DFM tool, free EDA, free 3D part files via the sister parts brand.

**Distinctive.** Single-piece minimum. A material-first parts gallery ("this is what aluminium / brass / ABS looks like"). Support hours are shown in the menu.

## 3. PCB Power (pcbpower.com), Indian, headquartered in Ahmedabad

**Homepage, top to bottom**

1. Header: About, Services, Resources, Why Choose Us, Sponsorship, Testimonials, Contact, Careers, plus Instant Quote, Login/Register, cart, phone and email.
2. Hero carousel.
3. **Tabbed instant-quote widget** with one tab per service: layout, rigid, flex, assembly, stencil, component sourcing.
4. About (history and values).
5. Industries served (around 20 icons).
6. Four "why us" points (including no minimum quantity).
7. Achievement counters.
8. Image testimonials and a large client logo wall.
9. Footer with certification badges, payment-method logos, Indian courier logos, chat widget.

**Navigation.** Services is a short six-item list. **Resources is a large grouped dropdown**: capabilities per service, design guidelines, pre-production engineering steps, materials and stack-ups, panel/packaging/solder-paste guidelines, offer evaluation, process, certifications, FAQs.

**Quote widget fields (per tab)**

- Layers.
- Assembly tab: number of components in bands rather than an exact count.
- Width × height (mm) and quantity.
- Stencil tab: stencil side (top / bottom / both).
- **Lead-time choice in working-day bands, selected up front.**
- The FAQ says you log in, open Instant Quote, enter specs and generate an offer, so **login is needed for the quote**. Separate free calculators give tentative estimates.

**Service page template.** The rigid-PCB page reuses the homepage blocks (carousel, tabbed widget, about, industries, why us, counters, testimonials, logos). Detailed capabilities live on separate Resources pages.

**Portal (dashboard menu and a blog post about the portal)**

- My Orders list: order no., service, quantity, order date, **current production stage, expected dispatch date, payment and invoice status**.
- Order actions: download invoice and documents, view PO, pay pending amounts, shipment details, update delivery address where allowed.
- Track Quotation and Track Inquiry as separate lists.
- Repeat Orders (uploaded Gerber/BOM/pick-and-place stay linked to the order for reuse).
- Unpaid Invoices, User Management (multiple users) and My Profile.
- **Query and Escalation pages**: a formal route for complaints.

**India-specific details worth learning from (from the FAQ)**

- 18% GST explained per service. Exemption process for education and SEZ customers. E-invoicing rules for B2B.
- 100% advance payment. Cards, net banking, wallets, NEFT/RTGS/IMPS, cheque or cash deposit.
- Free shipping within India, with typical transit days by metro, non-metro and remote areas. Carrier chosen by the supplier.
- Business-day counting with a morning cutoff.
- Support hours in IST, plus WhatsApp.

**Trust signals.** Years in business, customer and location counters, quality/UL badges and government/space-agency approvals, logo wall, image testimonials.

**Free tools.** Price estimator/calculators. No Gerber viewer or DFM tool was found.

**Distinctive.** It is the closest analogue to CADLETE's "service tabs on the homepage" idea, and it is a local competitor in Ahmedabad.

## 4. MFG.com (not fetched: HTTP 403)

From web-search results only (mostly 2006–2019 press, Wikipedia):

- An RFQ **marketplace**, not an instant-pricing site. Buyers post an RFQ with CAD files, technical and logistics requirements. The system auto-matches suppliers by equipment, capability, capacity and certifications. Suppliers ask questions privately and submit private bids. Buyers compare supplier profiles and ratings.
- Free for buyers. Suppliers pay a subscription.
- Owned by Shapeways since 2022, according to Wikipedia.
- Homepage structure, navigation, current RFQ fields, buyer dashboard and free tools were **not observed**.
- Idea worth noting: supplier "profiles with ratings" are the trust device, and buyer and seller can ask each other questions inside the RFQ.

## 5. Xometry (xometry.com; xometry.sg not fetched)

**Homepage, top to bottom**

1. Promo banner, then header with Get Instant Quote and Log in/Register.
2. Nav dropdowns: Solutions, Industries, Become a Supplier.
3. Hero: quote headline, one button, **the list of accepted CAD formats**, and a secure-upload note.
4. **Certification strip right under the hero.**
5. Image carousel.
6. Key figures (buyers, suppliers, rating, parts shipped).
7. **Service tabs** (CNC, 3D printing, sheet & tube, injection molding, high-volume metal), each with Learn more and Quote buttons.
8. Four value blocks, then case-study cards, short testimonials and a sales CTA ("talk to our team").
9. Process video, news grid, contact form, footer (sustainability badge, link columns, certifications again).

**Navigation.** Solutions is a mega menu: manufacturing processes in six families (additive with about 13 sub-types, CNC, sheet/tube, injection molding, other plastics, metal production), value-added services and enterprise. Industries is a separate menu. Text only, no icons.

**Instant quote**

- **An account is required** before an instant quote appears, according to the help centre.
- A **"test drive" with sample parts** lets visitors try the quoting tool with no file and no account.
- Upload proposes a process and material. "Edit configuration" covers process, material, finish, quantity, inspection reports, threads/inserts, certifications and ITAR, with price and lead time updating live.
- An Analyze tab lists automated DFM flags.
- **Lead time is a three-tier choice (Expedite / Standard / Economy)**, plus international economy. Each tier is priced, and Expedite rules out ground shipping.
- Unit and total price update as quantity changes.
- You can forward a quote to a purchaser or colleague. PO / net terms are available after credit setup.

**CNC service page template**

1. Hero with trust bullets, formats, quote CTA and "how it works" link, then four feature cards.
2. "On this page" jump links.
3. Overview, then a mid-page quote CTA.
4. Sub-process cards (milling, turning, routing, high volume).
5. Metal materials, then plastic materials (each a short note plus a link, plus a "custom material" option).
6. Applications.
7. Two-column capability table (Description / Notes: max size, lead time, tolerances, min feature, threads, edges, surface finish).
8. Finishes list with standards and thicknesses.
9. Process explainer, design-guide link, FAQs, pros and limits.
10. Talk to an expert, case studies, contact form.

**Portal (help centre and product posts)**

- Dashboard: start a new quote from previously uploaded parts, two most recent quotes, active orders.
- **Granular customer-visible milestones**: order review → assigned to supplier → materials received → ready → production started → finishing started → finishing complete → ready for inspection → inspection started → inspection passed → preparing shipment → shipped → delivered. Also partial shipment, on hold, cancelled and returns.
- Order detail: per-line-item status, tracking numbers, packing lists.
- **One-click Reorder** that creates a new quote from a past order.
- Tool library for molds (tool progress, reorder without tooling).
- Parts library and team workspace (a shared dashboard switchable from the personal one).

**Trust signals.** Certification strip (repeated in the footer), counts, review score, named case studies, patent note, security statements.

**Free tools.** Free CAD add-ins (live pricing inside the designer's CAD program), thread/tap-drill calculator, sheet gauge chart, design / materials / finishes guides, the quoting test drive.

**Distinctive for first-timers**

- The sample-part test drive.
- Formats listed in the hero.
- Jump links on long service pages.
- A "custom material" escape hatch that routes the request to manual review.

## 6. Fictiv (fictiv.com)

**Homepage, top to bottom**

1. Promo banner, header (mega menus, Log in, quote button).
2. Hero with five bullets, a free-pricing CTA and "talk to our team".
3. Multi-quantity pricing spotlight with a video.
4. Capabilities grid (seven processes).
5. Parent-company block, then four value pillars.
6. How it works.
7. **NDA inquiry block.**
8. Platform overview (instant quote, automated DFM, online tracking).
9. Lifecycle strip.
10. Tariff/sourcing section.
11. Global network stats and regions.
12. Support blocks (AI plus human, quality and program management, teams).
13. Success story, digital resources, closing sign-up form, footer (offices, certificate, newsletter).

**Navigation.** Mega menus for Capabilities (cards with short descriptions, no icons), Solutions, Industries, Resources and Company.

**Instant quote**

- **Sign-up is required.** Every homepage CTA goes to account creation.
- Upload a 3D model and/or 2D drawing. The engine reads drawing callouts.
- **Up to five quantities compared in one quote.**
- A "lead time optimizer" balances price against lead time.
- DFM issues are split into _warnings_ (you can proceed) and _failures_ (you must revise before checkout).
- Complex or production work goes to an RFQ.

**CNC service page template**

1. Hero (video background) with two CTAs: instant and production quote.
2. Capabilities cards, then a feature list.
3. **Tolerance table with columns by condition**: metals with drawing / plastics with drawing / no drawing at a stated general standard.
4. Materials list, then expandable material cards (description, per-material lead time, finishes, grades) and a datasheet link.
5. **Finishes table** (name, applicable materials, colours, combinable with).
6. Design guides (gated download), DFM explanation, drawing reconciliation.
7. Lead times, quality and inspection, FAQs.

**Portal**

- Real-time production status, **virtual inspection photos**, shipping updates.
- Order detail with Reorder, invoice download, inspection data and the CAD files.
- Reorder creates a fully configured quote. A parts library lets you reorder single parts.
- Mold library for tooling reorders and modifications.
- Team workspaces with search by file name, PO, order ID, purchaser or email.
- Quality documents (inspection report, certificates of conformance, material certs) stored per order.

**Trust signals.** Customer-share claim, counts, ISO certificate, logos on the service page, named testimonial, on-time delivery rate, NDA acceptance.

**Free tools.** Tolerance-stack spreadsheet, press-fit calculator, a CNC "part complexity" quiz, a 3D-printing material selector, a materials assistant, ebooks.

**Distinctive for first-timers**

- The NDA invitation.
- Warning-versus-failure DFM language.
- Tolerances shown "with drawing vs without drawing" (very clear for beginners).

## 7. Protolabs (protolabs.com)

**Homepage, top to bottom**

1. Promo banner (downloadable materials poster).
2. Header (menu, search, region, sign in, instant quote).
3. Hero with two CTAs: instant quote and production quote. A certification line under it.
4. Customer logo strip.
5. **Four service tabs** (injection molding, CNC, 3D printing, sheet metal), each with thumbnail, pitch, three bullets and a link.
6. Speed pitch, then **"What's new" release cards.**
7. Production pitch, a four-step how-it-works, engineering support (free DFM, applications engineers by phone/email).
8. Lifecycle stages, industries, resource cards, footer.

**Navigation**

- Services mega menu: each service has its own sub-process group.
- **Materials menu with two entry routes: by service or by material type.**
- Industries menu (with certifications), a long Resources list, About.

**Quote**

- Sign-in / account is part of the flow (ProDesk platform, launched February 2026).
- Drag-and-drop or pick from saved files (STEP, IGES, native CAD, zip).
- Configure material, secondary operations and finish, with live price.
- Choose a lead time.
- DFM shown as **green/yellow/red markers**, with "recommended" vs "required" changes. Required changes block ordering until a new file is uploaded.
- A "compare pricing" link per part for quantity price points.
- The quote is emailed with a link back to the project.
- A separate production-quote form asks name, company email, phone (optional), description, service (or "decide later") and an export-control yes/no.

**CNC service page template**

1. Hero (CTA plus certifications).
2. Quote banner.
3. Material accordions (metals, plastics).
4. Finishes.
5. **Capability tables with two columns: in-house factory vs partner network**, in inches with mm in brackets.
6. Design guideline links plus a gated guide.
7. Lead times, FAQs.

The sheet-metal page adds a **capability-to-lead-time map** (tabs for faster and standard lead-time tiers, showing which features qualify for each).

**Portal (ProDesk, from press and help)**

- Home with three big actions: new quote, start production project, reorder.
- Projects.
- **Production catalogue** (flag approved parts so teammates can reorder without requoting).
- Order history with **shipment-level detail for split shipments** (date, PO, qty, tracking).
- Quote and order sharing.
- Support centre for billing, documents and quality records, and access to applications engineers.

**Trust signals.** Certifications page, Fortune-100 claim, capability counts, a space-agency case study, factory size and tour video, automated inspection.

**Free tools.** Interactive DFM with every quote, a free physical design-aid cube, a moldability consultation, toolkits/guides, a materials poster, a material comparison tool, glossary, release notes.

**Distinctive**

- Release notes and "what's new" make the platform feel alive.
- Three-button portal home.
- The "decide later" option on the production form.

## 8. MakerVerse (makerverse.com), based in Berlin

**Homepage, top to bottom**

1. Header (menu, EN/DE/IT switcher, log in, quote).
2. Promo banner.
3. Hero with a link to a **process-choosing wizard**.
4. **Upload panel on the homepage**: suggested formats (STEP, STL), accepted formats, confidentiality note, and a **prohibited-content list** (IP infringement, export-controlled items, weapons).
5. Client logos, then an ISO badge.
6. Three service blocks (on-demand, serial production, engineering services).
7. Technology grid (each with Quote and Learn more).
8. Three "experience" panels.
9. Named executive testimonials, key figures, closing CTA, footer (address, cert logos).

**Navigation.** How it works (ordering, supply chain, IP protection, instant quotes, business offer), Capabilities (CNC, additive sub-processes, molding, casting, sheet metal, engineering, quality, framework agreements, post-processing), Resources (stories, advisor, hub, industries, FAQ), About.

**Quote**

- Upload up to 200 files, 3D plus drawings. The platform auto-matches drawings to models and the user confirms the pairing.
- Choose technology, material, finish and quality requirements.
- **Lead time: Standard / Express / Economy**, plus a "need a different lead time?" request.
- The quote shows a **binding price and a fixed delivery date**.
- Fallbacks: **target-price request** (you get a match or a counter-offer), engineering review within a stated time, framework agreements for series production.
- Instant quotes cover CNC, additive and some sheet metal. Molding, special materials and custom finishes go to manual RFQ.
- B2B only (VAT ID required), with a minimum order value.
- Login requirement before price was not stated on fetched pages.

**CNC service page template** (`/cnc`)

1. Hero (binding price and date).
2. Quote CTA.
3. Process types.
4. Materials (count plus notes on popular choices).
5. Finishes (count only).
6. **Bulleted specs instead of a table** (general tolerance standard, tighter on request, max sizes for milling and turning).
7. Drilling-depth rules, lead-time tiers with benchmark examples.
8. Quality (double QC, quality docs, data-security certification, GDPR).
9. FAQs (quote speed, is it binding, lower price, formats, size, do I need to talk to sales, quality docs).

**Portal (FAQ)**

- Transactions list for quotes and orders, including Draft status.
- Download quality reports after shipping.
- Add extra reports (material certs, dimensional reports, CT scans) through "edit specifications".
- Profile with separate shipping and billing addresses and VAT ID.
- Deactivate/reactivate the account. GDPR deletion by request.
- Payment by card or bank transfer within 30 days of receiving parts.
- An order feedback and claims form.

**Trust signals.** ISO badge, data-security certification, client logos, named testimonials, counts, a stated quality guarantee, an IP-protection page, EU-hosted encrypted files, custom NDAs on request.

**Free tools.** Process wizard / material advisor, procurement-savings calculator, resource hub with videos.

**Distinctive for first-timers**

- The wizard for "I don't know which process I need".
- Target-price option.
- Plain-language FAQ ("do I need to talk to sales?").
- Prohibited-content list next to the upload area.
- Drawing-to-model auto-pairing.

---

## Cross-competitor comparison

| Site       | Fetched?                       | Price before account?                                        | Services (relevant to CADLETE)                                            | Fields asked before upload / at quote                                             | Lead-time choice                                                             | Portal features (public evidence)                                                                                                                        | Free tools                                                                           |
| ---------- | ------------------------------ | ------------------------------------------------------------ | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| JLCPCB     | Yes                            | Marketing says yes for PCB (not live-tested); login to order | PCB, PCBA, stencil, layout, 3D print, CNC, sheet metal (via sister sites) | Layers, W×L, qty on homepage. Full spec form visible before upload                | Build-time tiers after basic specs (exact list not captured)                 | Order history (file-review + order status), production progress, tracking, invoices, file manager, messages, coupons                                     | Gerber viewer, DFM viewer, impedance and stiffener calculators, 3D preview, free EDA |
| JLCCNC     | Yes (form fields not captured) | Not stated. CNC page indicates submit, then manual quote     | CNC, EDM, sheet metal, 3D print, PCB                                      | Upload first. Options after upload (per FAQ)                                      | Not observed                                                                 | Same pattern as JLCPCB                                                                                                                                   | 3D viewer, DFM, free EDA                                                             |
| PCB Power  | Yes                            | No (login for instant quote). Free estimator calculators     | PCB layout, rigid, flex, assembly, stencil, sourcing                      | Per-tab: layers, component-count band, W×H, qty, stencil side, **lead-time band** | Yes, working-day bands chosen up front                                       | My Orders (stage, dispatch date, payment and invoice status), repeat orders, quotes and inquiries tracking, unpaid invoices, users, query and escalation | Price calculators only                                                               |
| MFG.com    | **No (403)**                   | N/A (RFQ marketplace, competitive bids)                      | Broad contract manufacturing via suppliers                                | RFQ with CAD, specs, logistics (from 2019 press)                                  | N/A                                                                          | Not observed                                                                                                                                             | Not observed                                                                         |
| Xometry    | .com yes; **.sg no (403)**     | No (account first). Sample-part test drive without account   | CNC, 3D print, sheet/tube, molding, casting, finishing, assembly          | Upload first; then process, material, finish, qty, inspection, threads, certs     | **Expedite / Standard / Economy** (+ international)                          | Dashboard, 13-step milestones, line-item status, packing lists, one-click reorder, parts and tool libraries, team workspace                              | CAD add-ins, thread calculator, gauge chart, guides                                  |
| Fictiv     | Yes                            | No (sign-up first)                                           | CNC, 3D print, sheet metal, molding, urethane casting, die casting        | Upload 3D and/or 2D. Up to 5 quantities                                           | Lead-time optimizer (price vs time)                                          | Status, inspection photos, quality docs, reorder, parts and mold libraries, teams, invoice download, search                                              | Tolerance and press-fit calculators, complexity quiz, material selector              |
| Protolabs  | Yes                            | Account part of flow (ProDesk)                               | Molding, CNC, 3D print, sheet metal                                       | Upload first; material, secondary ops, finish, qty                                | Yes (chosen in configurator; sheet-metal features mapped to lead-time tiers) | 3-action home, projects, production catalogue, split-shipment tracking, sharing, document support centre                                                 | Interactive DFM, design cube, material comparison, guides                            |
| MakerVerse | Yes (CNC stub page)            | Not stated. B2B account with VAT ID                          | CNC, additive, sheet metal, molding, casting, engineering                 | Upload up to 200 files, drawings auto-paired; tech, material, finish, quality     | **Standard / Express / Economy** + custom request                            | Transactions list, drafts, report downloads, extra report requests, addresses, VAT, claims form                                                          | Process wizard, savings calculator                                                   |

Patterns that recur across the field:

- Upload sits in or right under the hero.
- Accepted formats and a confidentiality note sit beside the upload area.
- Service tabs or cards each carry their own quote button.
- Long service pages are built from the same blocks: materials, finishes, capability table, guidelines, FAQ.
- Lead time is a priced choice, not a fixed promise.
- The portal is centred on "reorder", documents and granular status.

---

## What CADLETE Mfg should do

Ordered by priority. P1 means do it for launch, P2 soon after, P3 later. Each item is a pattern adapted to CADLETE, not a copy. The current product spec (`docs/product-specification.md`) already plans instant pricing for 3D printing, laser cutting and PCB fabrication, and engineer review for the rest. These recommendations assume that split.

### Homepage

1. **P1. Put the quote widget in the hero, organised by service tabs.** Group the 11 services into four tab families: _Machined & printed parts_ (CNC, 3D printing, laser cutting, sheet metal), _Molding & casting_ (injection molding & tooling, vacuum casting, die casting), _Electronics_ (PCB fabrication, PCB assembly, box build) and _Packaging_. On mobile, collapse the tabs into a service dropdown. Each tab has a drop zone plus 3–4 key fields (see item 6) and one button.
2. **P1. Recommended section order (top to bottom):**
   1. Slim utility bar: India / Europe region switch, which changes currency display and tax notes; contact; sign in.
   2. Header.
   3. Hero with the tabbed widget, and beside it four reassurance lines: the 24-hour response, NDA on request, files kept confidential, offices in India and Germany.
   4. "How it works" in four honest steps: upload → engineer check → quote → make & ship.
   5. Services grid by family.
   6. **The design-plus-manufacturing differentiator**: "one team from sketch to box build". This is something none of the pure-manufacturing sites can say, and it suits a product-design company.
   7. Verified-facts strip (item 20).
   8. Real project gallery (only work CADLETE may show).
   9. Free tools teaser (CAD and Gerber viewer).
   10. FAQ (files, confidentiality, GST/VAT, payment, shipping).
   11. Final CTA with the three office addresses.
   12. Footer.
3. **P1. List accepted file formats and the confidentiality and prohibited-content note right at the upload area.** Every competitor does this. Only list formats the platform actually parses ("supported" vs "accepted for review", as the spec already distinguishes).
4. **P2. Add a "Not sure which process?" path.** A short three- or four-question guide (material type, quantity, size, metal or plastic) that suggests one or two services and opens that tab. MakerVerse's wizard and Fictiv's quiz show demand for this. Use our own questions and flow.

### Navigation

5. **P1. Use a Services mega menu built on the same four families as the widget**, with a simple original icon per service and one-line descriptions. Add separate top-level items for Tools, How it works, About (team, offices) and Contact, plus a persistent "Start a quote" button. Offer "Browse by material" as a second route into services (Protolabs-style dual entry) once material pages exist.

### Service-tab quote widget (fields before or at upload)

6. **P1. Ask only what drives price and feasibility. Make everything else optional and folded.** Suggested required fields per tab (check against `quoting-sop.md`):
   - **CNC machining:** CAD file (+ optional PDF drawing) · material family (aluminium / steel / stainless / brass / plastic / other / not sure) · quantity · finish (as-machined / coated / not sure) · "tolerances on drawing?" yes/no.
   - **3D printing:** file · process (only processes offered, plus "help me choose") · material · colour · quantity · **unit check (mm/inch)**, because STL has no units.
   - **Sheet metal:** STEP (+ DXF flat pattern optional) · material · thickness · quantity · bends yes/no · hardware/welding yes/no · finish.
   - **Laser cutting:** DXF/DWG · material · thickness · quantity · "bending needed?" (routes to sheet metal).
   - **Injection molding & tooling:** file · resin family · first-order quantity + expected yearly volume · tool type (prototype / production / not sure) · surface texture · overmold or insert yes/no.
   - **Vacuum casting:** file or master model status (have one / need one) · quantity · material behaviour (rigid / flexible / clear) · colour.
   - **Die casting:** file · alloy family · yearly volume · post-machining yes/no · finish.
   - **Packaging:** packaging type · product dimensions or dieline upload · quantity · print sides/colours · material (board / corrugated / other) · sample wanted yes/no.
   - **PCB fabrication:** Gerber zip · layers · board size W×L · quantity · thickness · solder-mask colour · surface finish. **Auto-fill size and layer count from the Gerber viewer** where the parser can read them.
   - **PCB assembly:** Gerber + BOM + pick-and-place · sides (top / bottom / both) · quantity · parts sourcing (we source / you supply / mixed) · testing needed yes/no.
   - **Box build:** short description · BOM / assembly drawings · quantity (first order + forecast) · what is included (PCBA, enclosure, cables, packaging, labelling) · testing yes/no.
7. **P1. Offer price before account for the instant services, as a decision to take explicitly.** JLCPCB shows a price without sign-up. Xometry, Fictiv, Protolabs and PCB Power require an account. Our spec currently requires sign-in in the client app and sends anonymous visitors to the marketing form. Recommendation: let visitors see an _instant or labelled preliminary_ price for 3D printing, laser cutting and PCB fabrication, and require an account only to save, approve or pay. If that stays out of scope, borrow Xometry's idea: a sample-part demo that shows what the quote screen looks like.
8. **P1. Beside the price, show:**
   - the quote mode label (Instant / Preliminary estimate / Engineer quote), already in the spec
   - **up to 3–5 quantity breaks side by side** (Fictiv, Protolabs)
   - the validity date
   - lead-time options **only when the pricing rules define them** (for example "standard" and "faster", each priced). Never invent day counts.
   - a "need a different date or target price?" link that sends the request to engineer review (MakerVerse).
9. **P2. DFM messages in two severities.** "Can proceed, worth checking" vs "must change before we can quote firmly". Show them as markers on the 3D or Gerber preview. This fits the spec's "hold on firm quotations while a must-change point is open".

### Service pages

10. **P1. Use one reusable template for all 11 services:**
    1. Hero with the service's own quote CTA, which opens the widget on that tab.
    2. Jump links.
    3. What we make (sub-processes).
    4. Materials (cards or accordion, with a "material not listed? ask us" option).
    5. Finishes table (finish / suits which materials / colours / can combine with).
    6. Capabilities table: **only values CADLETE has verified**. Leave a row out rather than guess.
    7. Design guidelines (ungated, short).
    8. "What we need from you" (files, drawings, quantities).
    9. How quoting works for this service (instant vs engineer review).
    10. FAQs.
    11. Related services.
    12. Final CTA.
11. **P2. For tolerances, use the "with drawing / without drawing" framing** (Fictiv's clearest idea), stated as CADLETE's own policy once engineering confirms values.
12. **P2. Add material pages linked from service pages**, with a short explainer of when to choose each material. This also helps SEO, as JLCCNC's and Xometry's material guides do.

### Customer portal

13. **P1. Portal home with three large actions: New quote · Reorder · Track.** Below them, "waiting on you" items (approvals, engineering questions, payments) come before everything else. This matches the spec's "your move" home.
14. **P1. Jobs/orders list with columns:** reference, service, quantity, date, **current stage, expected dispatch (only when set by staff), payment status, document count**. Filters by status and service. Search by file name, PO and reference (PCB Power and Fictiv patterns).
15. **P1. Per-service, customer-visible milestone timelines** generated from the staff workflow. Example for CNC: received → engineer review → quote sent → approved → material in → machining → finishing → inspection → packed → shipped → delivered. Molding adds DFM report → tool build → first samples (T1) → sample sign-off. PCBA adds parts sourcing → SMT → inspection/test. Each step carries a timestamp. Optional photos at inspection (Fictiv's inspection photos are a strong trust builder).
16. **P1. One-click Reorder from any delivered order**, which creates a new quote with the same configuration and the latest file revision. Add a **Parts library** of approved, repeat parts (Protolabs' production catalogue idea), with file versions kept.
17. **P1. Documents tab per order:** quotation PDF, proforma, tax invoice (when generated), customer PO, packing list, inspection report, certificates if requested. Separate _Unpaid / pending payments_ view.
18. **P2. Account settings:** multiple shipping and billing addresses with **GSTIN for Indian customers and VAT ID for EU customers**; team members with roles (requester / approver / finance); notification preferences (email now, WhatsApp later if adopted); a formal **"raise a concern / escalation"** form per order (PCB Power, MakerVerse).

### Staff workflow visibility

19. **P1. The customer timeline is a filtered view of the staff status model.** Every staff status is flagged "customer-visible" or "internal" (the spec already has this). Show the **current owner as a first name and role** (for example "<first name>, engineering"), but only if staff agree. Clearly mark "waiting on customer" states such as engineering questions. Add an internal timer on the 24-hour first-response promise so the team keeps it. Customers should only ever see the approved line "we respond to every enquiry within 24 hours", never a countdown.

### Free tools

20. **P1. Build a free browser CAD viewer (STEP/STL/OBJ/3MF)** with orbit, section, measure, bounding box, volume, a unit check and a "Get a quote for this part" button that hands the file to the widget. **P1/P2: a free Gerber viewer** with layer toggles, board outline size, layer count and drill view, handing off to the PCB tab with auto-filled fields. If files are processed only in the browser, say so; otherwise say exactly where they are stored. Later (P3): simple reference tools such as a sheet-thickness table, thread reference and unit converter, which are cheap SEO magnets.

### Trust signals that need no invented numbers

21. **P1. Show only the verified facts:** founded 2017 · 28+ people · offices in Ahmedabad, Rajkot (India) and Ludwigsburg (Germany) · customers in 18+ countries · "We respond to every enquiry within 24 hours". Put them in one strip on the homepage and on About.
22. **P1. Use process transparency instead of badges:**
    - real team photos and names (with consent)
    - real office addresses on a map
    - NDA available on request
    - a plain statement of how files are stored and who can see them (only true statements)
    - payment methods shown
    - GST/VAT registration details where legally appropriate
    - a sample (anonymised) engineering review or DFM report
    - case studies only with client permission
23. **P2. Add a public "What's new" / release-notes page** (Protolabs) to show the platform is maintained. It costs nothing and invents nothing.
24. **P2. Add an "India + Germany" explainer:** engineering and production in India, a European contact point in Germany. This answers the cost and trust question for EU buyers and the Germany link for Indian buyers. Keep it to what is true about where work is done.
25. **Do not:** show certification logos CADLETE does not hold, customer logos without written permission, star ratings without a real review source, or any count, tolerance, lead time or price not supplied by CADLETE.

---

## Do not copy

Avoid imitating these recognisable elements. Colour notes come from memory, not from the fetched text, so verify against screenshots. Several of these brands lean on blue-led palettes, so a distinct primary colour also helps CADLETE stand out.

- **JLCPCB / JLCCNC / JLC3DP:**
  - "JLC" naming and logos
  - the three-field layers / size / qty homepage bar as a carbon copy (our widget is service-tabbed and upload-led)
  - floating coupon button and coupon-centre mechanics
  - "$2 / monthly special" price hooks
  - the exact mobile bottom-tab set
  - the product-tile strip at the top of every quote page
- **PCB Power:**
  - the six-tab PCB-only widget layout and its labels (for example its offer-generation button wording)
  - the achievement-counter block
  - the industries icon grid as presented
  - its Resources mega-menu taxonomy
  - It is a direct local competitor in Ahmedabad, so visual distance matters most here.
- **MFG.com:** the supplier-bidding marketplace framing and "auto-matched suppliers" language (CADLETE manufactures and manages directly).
- **Xometry:**
  - the "Instant Quoting Engine" name (trademarked) and any "engine" branding
  - the certification-badge strip directly under the hero
  - the "Life of a Part" concept
  - "Teamspace"
  - the three-tier lead-time naming used exactly as theirs (choose our own tier names)
  - the "X" logo motif
- **Fictiv:**
  - the four alliterative value pillars
  - "Materials.AI" and "Lead Time Optimizer" names
  - the dark video-hero style on service pages
  - "Fictiv Teams" branding
- **Protolabs:**
  - "ProDesk", "Design Cube", the periodic-table-of-materials poster
  - its speed / "pro" slogans
  - the factory-vs-network two-column capability table
  - the four-tab homepage services block as designed
- **MakerVerse:**
  - the "Experience" three-panel block
  - "binding quotes" headline framing
  - its wizard name and flow
  - the prohibited-content list wording (write our own policy text)
  - the "Target Price" feature name (if we offer it, call it something else)

---

## Sources

Pages fetched:

- https://jlcpcb.com/
- https://cart.jlcpcb.com/quote
- https://jlcpcb.com/RGE
- https://jlcpcb.com/help/article/385-Order-Status
- https://jlcpcb.com/about-us/how-it-works
- https://jlccnc.com/
- https://jlccnc.com/cnc-machining-quote
- https://jlccnc.com/sheet-metal-fabrication
- https://jlccnc.com/help/article/track-order
- https://jlc3dp.com/3d-printing-quote
- https://www.pcbpower.com/
- https://www.pcbpower.com/rigid-pcb-fabrication
- https://pcbpower.com/general-faqs
- https://pcbpower.com/blog-detail/6-ways-pcb-customer-portal-saves-time
- https://www.xometry.com/
- https://www.xometry.com/capabilities/cnc-machining-service/
- https://www.xometry.com/cnc-machining-quote/
- https://www.xometry.com/how-xometry-works/
- https://www.xometry.com/resources/blog/lead-time-options/
- https://www.xometry.com/resources/blog/improved-order-statuses/
- https://www.xometry.com/resources/blog/product-update-your-personalized-dashboard/
- https://www.fictiv.com/
- https://www.fictiv.com/cnc-machining-service
- https://www.fictiv.com/help-center
- https://www.fictiv.com/our-platform
- https://www.protolabs.com/
- https://www.protolabs.com/services/cnc-machining/
- https://www.protolabs.com/services/sheet-metal-fabrication/
- https://protolabs.com/prodesk/
- https://protolabs.com/help-center/quoting-platform
- https://www.makerverse.com/
- https://www.makerverse.com/cnc
- https://www.makerverse.com/capabilities/cnc-machining/ (empty stub)
- https://www.makerverse.com/ordering/
- https://makerverse.com/instant-quotes
- https://www.makerverse.com/faqs/

Refused (403):

- https://www.mfg.com/
- https://xometry.sg/cnc-machining/

Search-only evidence (snippets, not full reads):

- JLCPCB help on registration and build time
- Xometry help-centre articles on accounts, reorder and test drive
- Fictiv help-centre articles on reorder, quality documents and the tools listing
- Protolabs ProDesk press coverage
- MFG.com press coverage (thefabricator.com, mmsonline.com, manufacturingtomorrow.com, en.wikipedia.org/wiki/MFG.com)
