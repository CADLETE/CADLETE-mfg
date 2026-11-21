# Repository audit (quote portal, October 2026)

> **Historical record (10 October 2026).** This audit describes the repository before the platform was moved out of the website on 11 October 2026. Paths such as `server/`, `src/portal/`, `/portal/`, `/admin/` and `/instant-quote/` no longer exist: the platform now lives in `crm/` and the website holds none of it. See `architecture.md` for the current layout.

Audit of `cadlete-web2.0` before the quotation, order and client portal was added.

## What existed

| Area              | Finding                                                                                                                                                                                                                                        |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Website           | Astro 7 static site (`output: static`), Tailwind 4, MDX. ~378 pages, English + German. Built by `npm run build`, deployed as static files to Hostinger (Apache, `public/.htaccess`) from `main`; a Vercel deployment also exists.              |
| Backend           | None. No server, no database, no authentication, no payments.                                                                                                                                                                                  |
| Lead capture      | Every form (contact, RFQ modal, toolkit, chat, careers) posts to FormSubmit.co (`src/config/forms.ts`). The RFQ modal collects files by email attachment.                                                                                      |
| Toolkit           | `/tools` has 5 tool pages (Manufacturing Method Recommender, BOM Risk Checker, DFM Path Advisor, Smart BOM Sourcing, Local Part Sourcing). Front end only: they collect leads; no analysis backend exists (`.claude/docs/toolkit-roadmap.md`). |
| Design system     | Brand tokens in `src/styles/global.css`, exposed as `bg-brand-*` / `text-brand-*`. Poppins + Inter. Locked rules in `CLAUDE.md` (no hard-coded hex, section labels, no em dashes, section spacing).                                            |
| Header            | `src/components/Nav.astro` was being redesigned (uncommitted) and already shows an "Instant Quote" nav item, "Get Instant Quote" button and a "Client portal (Soon)" placeholder.                                                              |
| Supplier research | `.claude/docs/supplier-onboarding/` holds a researched inventory of PCB quote-tool fields (JLCPCB, PCBWay, PCB Power). Reused for the PCB configurator options.                                                                                |
| Tests             | No test suite for the site. Visual checks are done with `agent-browser`.                                                                                                                                                                       |

## Inputs that were missing

- The master prompt refers to an attached technology-stack document and a market-research document. Neither was attached or found on disk. Decisions below follow the prompt itself.
- The prompt was truncated at section 24 ("Performance and scalability"). Anything after that (likely deployment, deliverables and acceptance criteria) was not received.

## Integration points used

- `PageLayout.astro` / `BaseLayout.astro` (with `noindex`) for portal pages; a bare `AdminShell.astro` for the staff console.
- Brand tokens and `FaqAccordion.astro` / `CTABand.astro` / `SectionLabel.astro` on `/instant-quote/`.
- `data-open-rfq` (existing RFQ modal) as the fallback while the portal is disabled.
- The segmented sitemap in `astro.config.mjs` and `public/robots.txt`.

## Risks found

1. **Static hosting.** Hostinger shared hosting serves files only. The portal API needs a Node.js host and PostgreSQL. The site keeps deploying statically; the API is a separate service (see `architecture.md`).
2. **robots.txt group override.** Each named crawler group (GPTBot, Googlebot, Bingbot, ...) has its own `Allow: /`, which overrides the `*` group, so the existing `Disallow: /internal/` only applies to unnamed bots. The new `/portal/` and `/admin/` rules were added to every group; `/internal/` was left unchanged pending a decision.
3. **Uncommitted header work** in `Nav.astro`, `global.css`, `de.ts` and others. The portal does not modify `Nav.astro`; `global.css` only gained new tokens.
4. **Root `tsconfig.json` included `server/`.** It now excludes it so the API keeps its own TypeScript settings.
5. **Prisma CLI advisories.** `npm audit` reports 4 high advisories in the Prisma CLI's dev tooling (bundled MySQL driver, config merge helper). They are not in the runtime path; track Prisma 7.x updates.
