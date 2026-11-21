# Linking cadletedesigns.com and cadletemfg.com

The two websites stay separate products: different repositories, hosting, databases and cookies. They are connected only by ordinary links,
so a problem on one never affects the other.

## From cadletemfg.com to cadletedesigns.com (done)

The link target is one setting in the customer app: `PUBLIC_WEBSITE_URL` (default `https://cadletedesigns.com`), read in
`apps/client/src/lib/site.ts`.

| Where on cadletemfg.com             | Link                                                                   |
| ----------------------------------- | ---------------------------------------------------------------------- |
| Black top bar, every page           | "Product design services" → cadletedesigns.com                         |
| Header menu                         | "Design help" → `/design-services/` (a bridge page with links to both) |
| Homepage, "No CAD yet?" section     | "Design help" and "cadletedesigns.com"                                 |
| Services page, "Where are you now?" | Design help and cadletedesigns.com                                     |
| Footer, every page                  | "Need it designed first? CADLETE Designs" button                       |
| About page                          | Portfolio, case studies and design services                            |

Design requests can also start on cadletemfg.com itself (`/quote/?service=product-development`, `mechanical-design`, `pcb-design`,
`firmware-software`), so a visitor who arrives for manufacturing can ask for design help without leaving.

## From cadletedesigns.com to cadletemfg.com (to do in the website repository)

Not changed from here: the website lives in its own repository (`D:\Cadlete Web-2.0`, branch `varun_dev`) and its own rules apply. Suggested
links, all plain `<a href>`; no scripts, API calls or shared cookies:

| Where on cadletedesigns.com                   | Link to                                                                | Suggested label                         |
| --------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------- |
| Header, next to the main call to action       | `https://cadletemfg.com/`                                              | "Order parts" or "Manufacturing portal" |
| Manufacturing menu, each process              | `https://cadletemfg.com/<service>/` (table below)                      | "Get an online quote"                   |
| Each manufacturing service page, quote button | `https://cadletemfg.com/quote/?service=<service>`                      | "Get a quote online"                    |
| Homepage manufacturing section                | `https://cadletemfg.com/`                                              | "Upload a file, get a price"            |
| Footer                                        | `https://cadletemfg.com/tools/cad-viewer/` and `/tools/gerber-viewer/` | "Free CAD viewer", "Free Gerber viewer" |
| Existing "Sign in / Sign up" entry (on hold)  | `https://cadletemfg.com/login/`                                        | "Customer sign in"                      |

Service addresses on cadletemfg.com:

| Process on cadletedesigns.com | cadletemfg.com service                                         |
| ----------------------------- | -------------------------------------------------------------- |
| CNC machining                 | `cnc-machining`                                                |
| Additive manufacturing        | `3d-printing`                                                  |
| Sheet metal fabrication       | `sheet-metal-fabrication` (and `laser-cutting` for flat parts) |
| Injection molding             | `injection-molding`                                            |
| Vacuum casting                | `vacuum-casting`                                               |
| Die casting / metal casting   | `die-casting`                                                  |
| Packaging boxes               | `packaging`                                                    |
| PCB fabrication               | `pcb-fabrication`                                              |
| PCB assembly                  | `pcb-assembly`                                                 |
| Box build assembly            | `box-build`                                                    |

Optional tracking: add `utm_source=cadletedesigns&utm_medium=referral&cta=<place>` to the quote links. The quote flow stores these on the
request (`attribution`), so the staff console shows where a request came from.

Until cadletemfg.com is live, keep the links behind a single setting on the website (as the old `PUBLIC_CRM_APP_URL` was), so they can be
switched on in one change.
