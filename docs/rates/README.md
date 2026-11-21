# Rate sheet

`CADLETE_Rate_Sheet.xlsx` holds CADLETE's own costs and prices for every manufacturing process, one tab per process (General, 3D Printing, CNC Machining, Laser Cutting, Sheet Metal, Injection Molding, Vacuum Casting, Metal Casting, Surface Finishing, PCB Fabrication, PCB Assembly, Box Build, Packaging, Shipping).

- Every rate starts as `XX`. VJ fills them in; `NO` means the process or option is not offered. A note starting "Approx." marks a rate to check; the platform flags every estimate that uses one.
- Column G holds a fixed code per row (for example `cnc.machine.vmc3`). The importer reads rows by this code, so codes must never change. A test builds its sheet from this template, so a code the platform needs that is missing here fails the tests.
- Once filled, the sheet contains confidential prices. Keep filled copies out of git (`*_filled.xlsx` and `*_Filled.xlsx` are ignored) and never publish them.

## How the platform uses it

1. **Import** (admin console, Rates): upload the filled sheet. It becomes a draft card showing rows not filled in, rows marked "not offered" or "Approx.", and every change against the published card.
2. **Publish**: tick the confirmation that every number is a real CADLETE rate. The old card is archived.
3. **Instant-quote rules**: "Create draft rules from this card" makes draft pricing versions for 3D printing, laser cutting and PCB fabrication. Check each in Pricing rules, then publish it.
4. **Cost estimates** (staff console, request page): CNC machining, sheet metal, injection molding, die casting, other casting, vacuum casting, PCB assembly, box build and packaging, worked out from the published card. "Add to quote" in the quote builder turns an estimate into quotation lines.

Until a card is published, instant quotes in development use the demo values in `apps/api/src/pricing/demo-params.ts` (flagged `isDemo`, refused in production), and cost estimates are not available.

## Margin and quantity discounts

A discount larger than margin / (1 + margin) sells below cost. With a 30% margin that limit is 23.1%: the filled sheet's 25% at 1,000+ would lose 2.5% per part, and 20% at 500+ keeps about 4%. The platform never discounts below cost (instant quotes and estimates stop at cost, and the rules report names the tiers), but those quantities then earn nothing. Lower the top discounts or raise the margin.
