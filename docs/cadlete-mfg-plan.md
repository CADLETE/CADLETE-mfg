# CADLETE Mfg: website and portal plan

**Started:** 21 November 2026. **Owner brief:** a dedicated custom-manufacturing ordering site, cadletemfg.com,
separate from cadletedesigns.com but linked to it both ways. Ordering should feel as easy as the JLC sites:
pick a service from icons at the top, see the matching specifications, see a price or quote status on the side,
place the order. Own design, never a copy. A web app where customers see every order, quote, mold passport and
shipment, and where CADLETE staff work. Free CAD and Gerber viewers.

This project continues the platform described in [CADLETE_Platform_Handoff.md](CADLETE_Platform_Handoff.md)
(Path A: the `crm/` code was brought over unchanged and then extended). Competitor findings are in
[research/competitor-research.md](research/competitor-research.md).

## 1. Decisions taken while the owner was away (review these)

| #   | Decision                                                                                                                                                                                                                                                                                                                 | Why                                                                                                                                                    | Easy to reverse?                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| 1   | **Quote before sign-in: yes.** Anyone can pick a service, upload files, set options and see the instant price or estimate. An account is needed only to send the request, approve a quotation or pay. Uses the API's existing guest workspace (`ALLOW_GUEST_QUOTES=true`), which moves into the account at sign-up.      | The owner asked for a JLC-style flow ("click, specs appear, price on the side, place it"). JLCPCB is the only reference that prices before an account. | Yes: set `ALLOW_GUEST_QUOTES=false`; the quote page then asks for sign-in first. |
| 2   | **One customer site:** the public pages and the customer portal are one app on one domain (`cadletemfg.com`). The portal home moved from `/` to `/dashboard/`; every other portal address is unchanged, so email links keep working.                                                                                     | Same origin means the guest quote, sign-up and portal share one session with no cross-site cookies, like JLC.                                          | Medium.                                                                          |
| 3   | **Staff and admin stay separate origins** (`staff.cadletemfg.com`, `admin.cadletemfg.com`), API at `api.cadletemfg.com`. Unchanged from the handoff.                                                                                                                                                                     | Security separation already built and tested.                                                                                                          | n/a                                                                              |
| 4   | **Brand lockup "CADLETE MANUFACTURING"** (owner, 21 Nov): the same cube, "CADLETE", and "MANUFACTURING" in red spread across the full width between two short red rules (where the Designs lockup says DESIGNS). The site name in text stays "CADLETE Mfg". Legal entity in footers and documents stays CADLETE Designs. | Keeps one family with the design brand; no new logo artwork needed.                                                                                    | Yes, one component.                                                              |
| 5   | **PCB estimate from typed specs** (layers, size, quantity, thickness, finish) on the homepage, without a Gerber, shown as a labelled estimate range. A firm instant price still needs the Gerber.                                                                                                                        | The JLC habit buyers know; honesty rule: no file means no "instant quote".                                                                             | Yes.                                                                             |
| 6   | **Capability figures** (tolerances, part sizes, best-fit quantities, sample and production times) are copied from the approved `manufacturingCapabilities.ts` on cadletedesigns.com and always labelled "typical, confirmed on your quote". Nothing new was invented.                                                    | Rule: never invent CADLETE numbers.                                                                                                                    | Yes, one content file.                                                           |
| 7   | **Free viewers run in the browser.** Files opened in the CAD viewer or Gerber viewer are never uploaded. "Get a quote for this part" then uploads it through the normal quote flow.                                                                                                                                      | Privacy, zero server cost, and a strong reason to visit.                                                                                               | n/a                                                                              |
| 8   | **Photos:** only real CADLETE project photos already published on cadletedesigns.com.                                                                                                                                                                                                                                    | The brand's real-imagery rule.                                                                                                                         | n/a                                                                              |

## 2. Site map (customer app, `apps/client`)

Public (static, indexable, no sign-in):

| Address                                                                                                                                                                                                             | Page                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `/`                                                                                                                                                                                                                 | Home: service-tab quote bar in the hero, how ordering works, services, quality, tools, design link, FAQ  |
| `/quote/`                                                                                                                                                                                                           | The full quote flow, open to guests (`?service=` preselects)                                             |
| `/services/`                                                                                                                                                                                                        | All services by family                                                                                   |
| `/cnc-machining/`, `/3d-printing/`, `/sheet-metal-fabrication/`, `/laser-cutting/`, `/injection-molding/`, `/vacuum-casting/`, `/die-casting/`, `/pcb-fabrication/`, `/pcb-assembly/`, `/box-build/`, `/packaging/` | One page per service line: quote entry, capabilities, materials, finishes, files, how quoting works, FAQ |
| `/tools/cad-viewer/`, `/tools/gerber-viewer/`                                                                                                                                                                       | Free in-browser viewers                                                                                  |
| `/how-it-works/`                                                                                                                                                                                                    | The seven-stop job track explained                                                                       |
| `/quality/`                                                                                                                                                                                                         | Inspection levels, documents, first-sample approval, mold passport                                       |
| `/design-services/`                                                                                                                                                                                                 | Bridge to CADLETE Designs (cadletedesigns.com)                                                           |
| `/about/`, `/contact/`, `/faq/`, `/legal/terms/`, `/legal/privacy/`                                                                                                                                                 | Company, contact, questions, legal drafts                                                                |

Portal (signed in, unchanged addresses): `/dashboard/`, `/jobs/`, `/projects/`, `/parts/`, `/molds/`, `/billing/`,
`/team/`, `/support/`, `/settings/`, `/quotes/new/`, `/request/`, `/order/`, `/confirm/`, `/mold/`. New in the portal
sidebar: Free tools (CAD viewer, Gerber viewer).

## 3. Build checklist

- [x] Bring the code over, own database cluster (port 5434), git on `develop`
- [x] Baseline gates: boundaries, lint, typecheck pass
- [ ] Baseline tests
- [ ] Brand: CADLETE MFG lockup, service icon set
- [ ] Public layout: header with services menu, footer with both sites, mobile menu
- [ ] Home page with service-tab quote bar
- [ ] Guest quote page `/quote/` (wizard works without an account; sign-up hands the draft over)
- [ ] PCB spec estimate endpoint + tests
- [ ] Service pages (11) from one content file
- [ ] Free CAD viewer and Gerber viewer (public and in the portal)
- [ ] Supporting pages: services, how it works, quality, design services, about, contact, FAQ, legal drafts, 404
- [ ] Portal: dashboard move, brand, tools link
- [ ] Staff and admin consoles: brand
- [ ] SEO: titles, descriptions, sitemap, robots
- [ ] Verify: all gates, production build, screenshots desktop and 390 px
- [ ] Docs: README, this plan, owner hand-back notes, marketing-site link snippet

## 4. Still for the owner

The open items from the handoff remain: domain purchase, hosting, real rates per service, tax, bank details, Razorpay
keys, duty table, AI switch-on, and legal review of the draft terms and privacy pages.
