/**
 * Public content for the CADLETE Mfg service pages, menus and the homepage
 * quote bar. One entry per manufacturing and electronics service line; the
 * slug is the API catalog slug, so `/quote/?service=<slug>` opens that line.
 *
 * Figures (tolerances, part sizes, best-fit quantities, sample and production
 * times) are copied from the approved capabilities content on
 * cadletedesigns.com (src/content/manufacturingCapabilities.ts, approved by the
 * owner as typical ranges) and are always shown as "typical, confirmed on your
 * quote". Do not add a figure here that is not published there.
 *
 * Photos are real CADLETE project photos already published on
 * cadletedesigns.com. Captions never claim a client, a machine or a place that
 * the photo does not show.
 */

export type Family = 'machined' | 'molded' | 'electronics' | 'packaging';

export const FAMILIES: { key: Family; name: string; blurb: string }[] = [
  { key: 'machined', name: 'Machining and fabrication', blurb: 'Parts cut, machined, bent or printed from your CAD.' },
  { key: 'molded', name: 'Molding and casting', blurb: 'Tooling and repeatable production in plastic and metal.' },
  { key: 'electronics', name: 'Electronics', blurb: 'Boards, assembly and finished products.' },
  { key: 'packaging', name: 'Packaging', blurb: 'Printed boxes, inserts and retail packs.' },
];

export interface Photo {
  src: string;
  alt: string;
}

export interface Figure {
  label: string;
  value: string;
}

export interface ServiceContent {
  slug: string;
  name: string;
  /** Tab and menu label. */
  short: string;
  family: Family;
  /** How a price is reached: instant from the file, or by an engineer. */
  quoting: 'instant' | 'engineer';
  tagline: string;
  h1: string;
  lead: string;
  meta: { title: string; description: string };
  hero: Photo | null;
  gallery: Photo[];
  /** Typical figures from the approved capabilities page. */
  figures: Figure[];
  materials: string[];
  finishes: string[];
  processes: string[];
  bestFor: string;
  files: string;
  tips: { title: string; text: string }[];
  faq: { q: string; a: string }[];
}

const img = (slug: string, file: string, alt: string): Photo => ({ src: `/images/${slug}/${file}.webp`, alt });

export const SERVICES: ServiceContent[] = [
  {
    slug: 'cnc-machining',
    name: 'CNC Machining',
    short: 'CNC machining',
    family: 'machined',
    quoting: 'engineer',
    tagline: 'Milled and turned parts in aluminum, steel, brass and engineering plastics.',
    h1: 'CNC machining, from one prototype to production batches',
    lead: 'Upload a STEP file and tell us the material. An engineer reviews every CNC part for fixturing, tolerances and cost, and sends a quotation you can approve online.',
    meta: {
      title: 'CNC Machining Service: Online Quote | CADLETE Mfg',
      description:
        'Custom CNC machined parts in aluminum, stainless steel, brass, POM and nylon. Upload your CAD for an engineer-reviewed quotation within 24 hours.',
    },
    hero: img('cnc-machining', 'cnc-machining', 'CNC-machined aluminum parts made by CADLETE'),
    gallery: [
      img('cnc-machining', 'control-arm-anodized', 'Anodized aluminum control arm, CNC machined'),
      img('cnc-machining', 'door-lock-bodies-batch', 'A batch of machined lock bodies'),
      img('cnc-machining', 'hanger-panel-vmc-machining', 'An aluminum panel being machined on a vertical machining center'),
    ],
    figures: [
      { label: 'Standard tolerance', value: '±0.05 to ±0.13 mm; precision ±0.01 to ±0.025 mm' },
      { label: 'Part size', value: 'Milled parts up to about 800 × 500 × 500 mm' },
      { label: 'Best-fit quantity', value: '1 to 5,000' },
      { label: 'First samples', value: '7 to 10 working days' },
      { label: 'Production', value: '2 to 4 weeks' },
    ],
    materials: [
      'Aluminum 6061',
      'Aluminum 7075',
      'Stainless steel 304',
      'Stainless steel 316',
      'Mild steel',
      'Brass',
      'POM (acetal)',
      'Nylon',
    ],
    finishes: ['As machined', 'Bead blasted', 'Anodized', 'Hard anodized', 'Powder coated', 'Plated'],
    processes: ['3-axis milling', '5-axis milling', 'Turning', 'Grinding and polishing', 'Threads and inserts'],
    bestFor: 'Metal prototypes, precision parts, fixtures and mold inserts.',
    files: 'STEP or IGES preferred. STL and native CAD are accepted for review. Add a PDF drawing for tolerances and threads.',
    tips: [
      {
        title: 'Send a drawing for tight tolerances',
        text: 'A 3D model gives the shape; a drawing tells us which faces and holes matter. Only call out tight tolerances where the part needs them.',
      },
      {
        title: 'Round inside corners',
        text: 'Cutters are round, so inside corners always have a radius. A slightly larger radius machines faster and costs less.',
      },
      {
        title: 'Keep pockets shallow',
        text: 'Deep, narrow pockets need long tools that cut slowly. Where you can, keep pocket depth modest compared with its width.',
      },
      { title: 'Name the threads', text: 'Model threaded holes at tap-drill size and list the thread on your drawing or in the notes.' },
    ],
    faq: [
      {
        q: 'Why is CNC priced by an engineer and not instantly?',
        a: 'Machining cost depends on setups, fixturing, tool reach and tolerances that a model alone does not show. An engineer checks each part so the price you approve is one we can hold.',
      },
      {
        q: 'How fast do I get a quotation?',
        a: 'We respond to every enquiry within 24 hours. If something in the design needs a decision, the engineer asks first, on your job page.',
      },
      {
        q: 'Can I order a single part?',
        a: 'Yes. There is no minimum order. The best-fit range of 1 to 5,000 is where machining usually gives the best price per part.',
      },
      { q: 'Do you sign an NDA?', a: 'Yes. Tick "NDA wanted" on any request and we send one before the engineer opens your files.' },
    ],
  },
  {
    slug: '3d-printing',
    name: '3D Printing',
    short: '3D printing',
    family: 'machined',
    quoting: 'instant',
    tagline: 'FDM, SLA and MJF parts for prototypes, fit checks and short runs.',
    h1: '3D printing with an instant price from your model',
    lead: 'Upload an STL, OBJ, 3MF or STEP file. We measure it in seconds and price it from the process, material and finish you choose. Clean files get an instant quote you can approve straight away.',
    meta: {
      title: '3D Printing Service: Instant Online Quote | CADLETE Mfg',
      description:
        'FDM, SLA and MJF 3D printing with instant online pricing. Upload STL, OBJ, 3MF or STEP files and order prototypes and short runs.',
    },
    hero: img('3d-printing', 'additive-manufacturing', '3D-printed prototype of a transport box'),
    gallery: [
      img('3d-printing', 'sla-ethernet-housings-set', 'SLA-printed housings for an Ethernet tester'),
      img('3d-printing', 'sla-pet-bowl-batch', 'A batch of SLA-printed pet bowl prototypes'),
      img('3d-printing', 'germiban-remote-fdm-vs-sla', 'The same remote housing printed in FDM and in SLA'),
    ],
    figures: [
      { label: 'Standard tolerance', value: 'FDM ±0.2 to ±0.5 mm; SLA ±0.1 to ±0.2 mm' },
      { label: 'Part size', value: 'FDM up to 1000 × 1000 × 1000 mm; SLA up to 400 × 400 × 400 mm; MJF up to 380 × 284 × 380 mm' },
      { label: 'Best-fit quantity', value: '1 to 100' },
      { label: 'First samples', value: '3 to 5 working days' },
      { label: 'Production', value: '1 to 2 weeks' },
    ],
    materials: ['PLA', 'PETG', 'ABS', 'TPU', 'SLA resin', 'Nylon PA12 (MJF)'],
    finishes: ['As printed', 'Sanded', 'Primed', 'Painted'],
    processes: ['FDM', 'SLA (resin)', 'MJF (nylon PA12)', 'Large parts printed in sections and joined'],
    bestFor: 'Prototypes, fit checks, jigs and short runs before tooling.',
    files: 'STL, OBJ and 3MF are priced instantly. STEP and IGES are measured and priced. Native CAD is accepted for engineer review.',
    tips: [
      {
        title: 'Check your units',
        text: 'STL files carry no units. We show the measured size so you can confirm millimeters or inches before you order.',
      },
      { title: 'Close the model', text: 'A watertight mesh gives a reliable volume and price. Open or broken meshes go to an engineer.' },
      {
        title: 'Pick the process for the job',
        text: 'FDM is economical for larger, functional parts; SLA gives fine detail and smooth surfaces; MJF nylon is tough and needs no supports.',
      },
    ],
    faq: [
      {
        q: 'Is the instant price final?',
        a: 'Yes, when it is labeled "Instant quote". If something needs a check (units, file issues, a large order), we show a labeled estimate instead and an engineer confirms it.',
      },
      {
        q: 'Which file should I upload?',
        a: 'An STL, OBJ or 3MF exported in millimeters is the fastest route to an instant price. STEP works too.',
      },
      { q: 'Can you print large parts?', a: 'Yes. Parts larger than the build volume are printed in sections and joined.' },
    ],
  },
  {
    slug: 'sheet-metal-fabrication',
    name: 'Sheet Metal Fabrication',
    short: 'Sheet metal',
    family: 'machined',
    quoting: 'engineer',
    tagline: 'Cut, bent, welded and finished sheet metal parts and enclosures.',
    h1: 'Sheet metal fabrication for brackets, enclosures and frames',
    lead: 'Laser cutting, CNC bending, welding, hardware insertion and finishing under one order. Upload a STEP or DXF, pick the material and thickness, and an engineer prices the full part.',
    meta: {
      title: 'Sheet Metal Fabrication Service: Online Quote | CADLETE Mfg',
      description:
        'Custom sheet metal parts: laser cutting, bending, welding, PEM hardware and powder coating in steel, stainless and aluminum. Upload your CAD for a quotation.',
    },
    hero: img('sheet-metal-fabrication', 'sheet-metal-fabrication', 'Fabricated sheet metal parts'),
    gallery: [
      img('sheet-metal-fabrication', 'heart-lung-cardiac-box', 'A fabricated sheet metal transport box'),
      img('sheet-metal-fabrication', 'cookware-weld-corner', 'A welded stainless steel corner'),
      img('sheet-metal-fabrication', 'bucket-powder-coated-open', 'A powder-coated sheet metal container'),
    ],
    figures: [
      { label: 'Standard tolerance', value: '±0.25 to ±0.50 mm; precision ±0.13 to ±0.20 mm' },
      { label: 'Part size', value: 'Sheet 0.5 to 6 mm thick; flat parts up to 3000 × 1500 mm' },
      { label: 'Best-fit quantity', value: '1 to 10,000' },
      { label: 'First samples', value: '7 to 10 working days' },
      { label: 'Production', value: '2 to 3 weeks' },
    ],
    materials: [
      'Mild steel (CRCA)',
      'Galvanized steel',
      'Stainless steel 304',
      'Aluminum 5052',
      'Aluminum 6061',
      'Aluminum 3003',
      'Aluminum 1100',
    ],
    finishes: ['Powder coat', 'Zinc plating', 'Brushed', 'PVD coating'],
    processes: ['Laser cutting', 'CNC bending', 'Welding', 'PEM hardware insertion', 'Tapping and countersinking'],
    bestFor: 'Enclosures, brackets, frames and panels.',
    files: 'STEP for bent parts (we unfold it), DXF for flat patterns. DWG and native CAD are accepted for review.',
    tips: [
      { title: 'One thickness per part', text: 'A bent part is made from one sheet, so model it with a single, constant thickness.' },
      {
        title: 'Keep holes away from bends',
        text: 'Holes too close to a bend line stretch when the part is formed. Leave some distance or add a relief.',
      },
      {
        title: 'Use standard hardware',
        text: 'Self-clinching nuts, studs and standoffs are faster and stronger than welding small threaded parts.',
      },
    ],
    faq: [
      {
        q: 'Do you need a flat pattern?',
        a: 'No. Send the 3D model and we unfold it. If you have a flat pattern you trust, attach it too.',
      },
      {
        q: 'Can you weld and paint the parts?',
        a: 'Yes. Welding, powder coating, zinc plating, brushing and PVD are quoted as part of the same order.',
      },
      { q: 'Is there a minimum order?', a: 'No. One part is fine; the best-fit range is 1 to 10,000.' },
    ],
  },
  {
    slug: 'laser-cutting',
    name: 'Laser Cutting',
    short: 'Laser cutting',
    family: 'machined',
    quoting: 'instant',
    tagline: 'Flat parts cut from sheet, priced from your DXF.',
    h1: 'Laser cutting with a price from your DXF',
    lead: 'Upload a DXF and we measure the cut length, holes and outline, then price the part from the material and thickness you pick. Parts with bends go to our sheet metal engineers.',
    meta: {
      title: 'Laser Cutting Service: Instant Online Quote | CADLETE Mfg',
      description: 'Custom laser-cut parts from your DXF in steel, stainless and aluminum, with instant online pricing for flat parts.',
    },
    hero: img('laser-cutting', 'cookware-laser-cut-blanks', 'Laser-cut stainless steel blanks'),
    gallery: [
      img('laser-cutting', 'heart-lung-laser-cut-lid', 'A laser-cut lid panel'),
      img('laser-cutting', 'air-box-cut-lettering', 'Lettering cut into a steel panel'),
      img('laser-cutting', 'bird-feeder-cut-panels', 'Decorative laser-cut panels'),
    ],
    figures: [
      { label: 'Sheet thickness', value: '0.5 to 6 mm' },
      { label: 'Flat part size', value: 'Up to 3000 × 1500 mm' },
      { label: 'Best-fit quantity', value: '1 to 10,000' },
    ],
    materials: ['Mild steel (CRCA)', 'Galvanized steel', 'Stainless steel 304', 'Aluminum 5052'],
    finishes: ['As cut', 'Deburred', 'Powder coat', 'Zinc plating', 'Brushed'],
    processes: ['Laser cutting', 'Deburring', 'Bending (quoted by an engineer)'],
    bestFor: 'Flat panels, brackets, gaskets, signage and blanks for bending.',
    files: 'DXF in millimeters is priced instantly. DWG is accepted for review.',
    tips: [
      { title: 'Close every outline', text: 'Open contours cannot be cut cleanly. Join every outline and remove duplicate lines.' },
      {
        title: 'One part per file',
        text: 'Put one part in each DXF, drawn at 1:1, with no title block or dimensions on the cutting layer.',
      },
      {
        title: 'Mind small holes',
        text: 'Holes much smaller than the sheet thickness may not cut cleanly. If you need them, ask an engineer.',
      },
    ],
    faq: [
      {
        q: 'What makes a laser part go to an engineer?',
        a: 'Bend lines, unclear units, open outlines or an order above the instant limit. You still see an estimate, and the engineer confirms it.',
      },
      {
        q: 'Can you bend my laser-cut parts?',
        a: 'Yes. Choose Sheet metal fabrication, or tick that your part has bends, and our sheet metal team quotes the whole part.',
      },
    ],
  },
  {
    slug: 'injection-molding',
    name: 'Injection Molding & Tooling',
    short: 'Injection molding',
    family: 'molded',
    quoting: 'engineer',
    tagline: 'Molds built for your volume, and plastic parts from first samples to production.',
    h1: 'Injection molding and tooling you own',
    lead: 'We design and build the mold with your part, review it for manufacturability, show you first samples on video and in hand, then run production. You own the mold from day one, with a mold passport in your account.',
    meta: {
      title: 'Injection Molding & Mold Tooling Service | CADLETE Mfg',
      description:
        'Custom injection molding and mold tooling: aluminum bridge and steel production molds, ABS, PP, PC, nylon, TPE. DFM review, first-sample approval and a mold passport.',
    },
    hero: img('injection-molding', 'injection-molding', 'Injection-molded parts and tooling'),
    gallery: [
      img('injection-molding', 'br-scan-four-cavity-mold', 'A four-cavity injection mold for a medical device housing'),
      img('injection-molding', 'air-purifier-production-batch', 'A production batch of molded air purifier parts'),
      img('injection-molding', 'fitness-cuffs-production-rows', 'Rows of molded fitness cuffs from a production run'),
    ],
    figures: [
      { label: 'Standard tolerance', value: '±0.10 to ±0.20 mm; precision ±0.025 to ±0.05 mm' },
      { label: 'Part size', value: 'From a few grams up to about 700 × 500 mm' },
      { label: 'Best-fit quantity', value: '500 to 100,000+ a year' },
      { label: 'First samples', value: '4 to 8 weeks after design sign-off' },
      { label: 'Production', value: '2 to 4 weeks per run' },
    ],
    materials: ['ABS', 'PP', 'PC', 'PC/ABS', 'Nylon PA6 and PA66', 'POM', 'TPE and TPU', 'Silicone'],
    finishes: ['Polished (SPI A/B)', 'Matte (SPI C/D)', 'Textured'],
    processes: [
      'Aluminum bridge molds',
      'Steel production molds',
      '1 to 8 cavities and family molds',
      'Overmolding and threaded inserts',
      'Pad printing, ultrasonic welding and assembly',
    ],
    bestFor: 'Repeatable plastic parts from a few hundred to many thousands a year.',
    files: 'STEP or IGES preferred; STL and native CAD accepted. Add a drawing for critical dimensions and cosmetic surfaces.',
    tips: [
      { title: 'Keep walls even', text: 'Uniform wall thickness cools evenly and avoids sink marks and warping.' },
      {
        title: 'Add draft',
        text: 'A small draft angle on walls in the direction the mold opens lets the part release cleanly, especially on textured faces.',
      },
      {
        title: 'Tell us your volume',
        text: 'Yearly volume decides the mold: aluminum bridge tooling for early runs, hardened steel for long production.',
      },
      { title: 'Vacuum casting first?', text: 'For 10 to 25 production-like parts before you commit to a mold, consider vacuum casting.' },
    ],
    faq: [
      {
        q: 'Who owns the mold?',
        a: 'You do, from day one. Each mold has a passport in your account with photos, steel, cavities, shot count and its history, and you can ask to move it.',
      },
      {
        q: 'How are tooling and parts priced?',
        a: 'Separately. The quotation shows the mold as a one-time tooling line and the parts with quantity breaks.',
      },
      {
        q: 'Do I see samples before production?',
        a: 'Yes. You see the first parts on video, then approve physical samples before any production run.',
      },
      {
        q: 'What if I already have a mold?',
        a: 'Choose "Parts from a mold I already have" on the request and describe it. An engineer checks it before we quote.',
      },
    ],
  },
  {
    slug: 'vacuum-casting',
    name: 'Vacuum Casting',
    short: 'Vacuum casting',
    family: 'molded',
    quoting: 'engineer',
    tagline: 'Silicone-mold polyurethane parts that look and feel like molded production.',
    h1: 'Vacuum casting for production-like prototypes',
    lead: 'A master model and a silicone mold give you small batches of polyurethane parts in rigid, flexible or clear grades, before you invest in an injection mold.',
    meta: {
      title: 'Vacuum Casting Service: Urethane Casting Quote | CADLETE Mfg',
      description: 'Vacuum casting in ABS-like, PP-like, rubber-like and clear polyurethane for small batches of production-like parts.',
    },
    hero: null,
    gallery: [],
    figures: [
      { label: 'Standard tolerance', value: 'About ±0.2 to ±0.3 mm' },
      { label: 'Part size', value: 'Up to about 400 mm' },
      { label: 'Best-fit quantity', value: '10 to 25' },
      { label: 'First samples', value: '2 to 3 weeks' },
      { label: 'Production', value: '1 to 2 weeks per batch' },
    ],
    materials: ['ABS-like PU', 'PP-like PU', 'Rubber-like PU', 'Clear PU'],
    finishes: ['As cast', 'Painted', 'Textured', 'Color matched'],
    processes: ['Master model', 'Silicone mold', 'Polyurethane casting'],
    bestFor: 'Small batches for testing, trade shows and pilot customers.',
    files: 'STL, STEP or IGES; native CAD accepted for review.',
    tips: [
      {
        title: 'Design as if for molding',
        text: 'Draft and even walls help here too, and make the move to injection molding easier later.',
      },
      {
        title: 'Plan the batch',
        text: 'Each silicone mold makes a limited number of parts. Tell us the total you need so we plan the molds.',
      },
    ],
    faq: [
      {
        q: 'When should I choose vacuum casting?',
        a: 'When you need 10 to 25 parts that look and behave like molded plastic, without paying for a production mold yet.',
      },
      { q: 'Can parts be colored?', a: 'Yes. Name the color, or a reference, on the request.' },
    ],
  },
  {
    slug: 'die-casting',
    name: 'Die Casting',
    short: 'Die casting',
    family: 'molded',
    quoting: 'engineer',
    tagline: 'Aluminum and zinc die-cast parts with dies, machining and finishing.',
    h1: 'Die casting in aluminum and zinc, with dies you own',
    lead: 'We build the die, cast the parts, machine the faces that matter and finish them. Upload your model, choose the alloy and your yearly volume, and an engineer prepares the quotation.',
    meta: {
      title: 'Die Casting Service: Aluminum & Zinc | CADLETE Mfg',
      description:
        'Aluminum ADC12 and A380 and zinc Zamak die casting with in-house dies, post-machining, powder coating, plating and PVD. Upload CAD for a quotation.',
    },
    hero: img('die-casting', 'die-casting', 'Zinc die-cast parts'),
    gallery: [
      img('die-casting', 'horse-handle-die-half-with-casting', 'A die half with a fresh zinc casting'),
      img('die-casting', 'zinc-bases-pvd-six-colors', 'Zinc die-cast bases in six PVD colors'),
      img('die-casting', 'aluminum-hanger-parts-raw-and-finished', 'Aluminum die-cast parts, raw and finished'),
    ],
    figures: [
      { label: 'Standard tolerance', value: '±0.20 to ±0.50 mm as cast; precision ±0.05 to ±0.10 mm' },
      { label: 'Part size', value: 'Parts up to about 300 mm' },
      { label: 'Best-fit quantity', value: '1,000 to 50,000+' },
      { label: 'First samples', value: '5 to 8 weeks after design sign-off' },
      { label: 'Production', value: '2 to 4 weeks per run' },
    ],
    materials: ['Aluminum ADC12', 'Aluminum A380', 'Zinc Zamak 3', 'Zinc Zamak 5', 'Stainless steel (investment casting)'],
    finishes: ['As cast', 'Powder coat', 'Plating', 'Anodizing (aluminum)', 'PVD'],
    processes: ['Zinc and aluminum die casting', 'Investment casting', 'Post-machining of critical faces and holes'],
    bestFor: 'Strong metal parts in volume: handles, housings, brackets and hardware.',
    files: 'STEP or IGES; native CAD accepted. Add a drawing for machined faces and tolerances.',
    tips: [
      { title: 'Even walls, generous radii', text: 'Metal flows and cools better through even sections with rounded corners.' },
      { title: 'Machine only what matters', text: 'Cast close to shape and mark the faces and holes that need machining on your drawing.' },
    ],
    faq: [
      { q: 'Who owns the die?', a: 'You do, and it has a passport in your account like every mold we build.' },
      {
        q: 'Is there a minimum quantity?',
        a: 'Die casting is best from about 1,000 parts. Below that, ask us: an engineer may suggest machining or a different casting route.',
      },
    ],
  },
  {
    slug: 'pcb-fabrication',
    name: 'PCB Fabrication',
    short: 'PCB fabrication',
    family: 'electronics',
    quoting: 'instant',
    tagline: 'Bare boards from your Gerbers, with an instant price.',
    h1: 'PCB fabrication with a price in seconds',
    lead: 'Type your board size, layers and quantity for an estimate, or upload a Gerber ZIP: we read the size and layer count from the files, you confirm them, and clean boards get an instant quote.',
    meta: {
      title: 'PCB Fabrication: Instant Online PCB Quote | CADLETE Mfg',
      description:
        'Order custom printed circuit boards online. FR-4, 1 to 6 layers, HASL, ENIG or OSP. Upload Gerbers for an instant PCB quote.',
    },
    hero: img('pcb-fabrication', 'pcb-fabrication', 'Fabricated printed circuit boards'),
    gallery: [
      img('pcb-fabrication', 'smart-film-boards-top-and-bottom', 'Bare boards shown top and bottom'),
      img('pcb-fabrication', 'saffranova-bare-control-boards', 'Bare control boards'),
      img('pcb-fabrication', 'smart-film-bare-boards', 'A set of bare circuit boards'),
    ],
    figures: [
      { label: 'Board material', value: 'FR-4, 1 to 6 layers (more on request)' },
      { label: 'Tolerance', value: 'Board outline ±0.2 mm; 0.15 mm trace and gap' },
      { label: 'Board size', value: 'Up to about 500 × 400 mm' },
      { label: 'Best-fit quantity', value: '5 to 10,000 boards' },
      { label: 'First samples', value: '5 to 10 working days' },
      { label: 'Production', value: '1 to 3 weeks' },
    ],
    materials: ['FR-4'],
    finishes: ['Lead-free HASL', 'ENIG', 'OSP'],
    processes: [
      'Thickness 0.8 to 2.0 mm (0.4 to 3.2 mm on request)',
      'Copper 1 to 2 oz (up to 4 oz on request)',
      'Smallest drill 0.3 mm (0.2 mm on request)',
      'Electrical test',
    ],
    bestFor: 'Prototype boards and production runs.',
    files: 'Gerber ZIP (RS-274X with drill files) is priced instantly. Single Gerber layers and Excellon files are accepted for review.',
    tips: [
      {
        title: 'Include an outline layer',
        text: 'A board outline lets us read the exact size. Without it, the size is confirmed by an engineer.',
      },
      { title: 'Zip the whole set', text: 'Put every copper, mask, silkscreen, outline and drill file in one ZIP.' },
      { title: 'Preview first', text: 'Open your ZIP in our free Gerber viewer to check the layers before you order.' },
    ],
    faq: [
      {
        q: 'Can I get a price without Gerber files?',
        a: 'Yes: type your specifications for an estimate. The firm price comes once we check your Gerbers.',
      },
      {
        q: 'What if my Gerbers show a different size or layer count?',
        a: 'We never price a board you did not mean to order. If your files and your choices differ, an engineer confirms the details with you.',
      },
      { q: 'Do you assemble boards too?', a: 'Yes. See PCB assembly, or start a box build request for a finished product.' },
    ],
  },
  {
    slug: 'pcb-assembly',
    name: 'PCB Assembly (PCBA)',
    short: 'PCB assembly',
    family: 'electronics',
    quoting: 'engineer',
    tagline: 'SMT and through-hole assembly with sourcing, programming and testing.',
    h1: 'PCB assembly, turnkey or consigned',
    lead: 'Send your Gerbers and BOM. Our electronics team reviews the BOM, sources the parts or uses yours, assembles, inspects, loads firmware and tests, and sends a quotation for the whole job.',
    meta: {
      title: 'PCB Assembly Service (PCBA): Turnkey & Consigned | CADLETE Mfg',
      description:
        'SMT and through-hole PCB assembly with component sourcing, AOI, firmware programming and functional testing. Upload Gerbers and BOM for a quote.',
    },
    hero: img('pcb-assembly', 'saffranova-power-board-assembled', 'An assembled power board'),
    gallery: [
      img('pcb-assembly', 'smart-film-rf-board-assembled', 'An assembled RF board'),
      img('pcb-assembly', 'assembled-pcbs', 'Assembled circuit boards for a medical device'),
      img('pcb-assembly', 'larp-armor-batch-boards-and-harnesses', 'A batch of assembled boards with harnesses'),
    ],
    figures: [
      { label: 'Technology', value: 'SMT and through-hole, one or both sides, BGA and fine pitch' },
      { label: 'Smallest parts', value: 'Down to 0402' },
      { label: 'Best-fit quantity', value: '10 to 5,000 boards' },
      { label: 'First samples', value: '2 to 3 weeks including parts' },
      { label: 'Production', value: '3 to 6 weeks' },
    ],
    materials: ['Turnkey: we source the BOM', 'Consigned: you supply the parts', 'Partial: a mix of both'],
    finishes: ['Automated optical inspection (AOI)', 'Functional testing', 'Firmware loaded and checked'],
    processes: ['SMT placement', 'Through-hole', 'BGA and fine pitch', 'Programming', 'Testing'],
    bestFor: 'Prototype and production assemblies, from a few boards to thousands.',
    files: 'Gerber ZIP, BOM spreadsheet and pick-and-place file. Add assembly drawings and test notes if you have them.',
    tips: [
      { title: 'A clean BOM saves days', text: 'List the manufacturer part number for every line, with designators that match the board.' },
      { title: 'Mark alternates', text: 'Say which parts may be substituted. It protects lead time when a part is short.' },
    ],
    faq: [
      {
        q: 'Can you make the bare boards too?',
        a: 'Yes. Choose "CADLETE makes them" for bare boards and we fabricate and assemble in one order.',
      },
      { q: 'Do you test the boards?', a: 'Every board is inspected. Functional testing is added when you choose it, to your test plan.' },
    ],
  },
  {
    slug: 'box-build',
    name: 'Box Build & Assembly',
    short: 'Box build',
    family: 'electronics',
    quoting: 'engineer',
    tagline: 'Finished products: PCBA, harnesses, enclosure, firmware, test and packing.',
    h1: 'Box build and product assembly',
    lead: 'Tell us what goes into the box: boards, enclosure, cable harnesses, firmware, testing, packaging and fulfillment. One team builds, tests and ships the finished product.',
    meta: {
      title: 'Box Build & Electromechanical Assembly | CADLETE Mfg',
      description:
        'Box build assembly: PCBA, enclosures, cable harnesses, firmware loading, functional test, packaging and fulfillment from one unit.',
    },
    hero: img('box-build', 'box-build-assembly', 'An assembled electronic product'),
    gallery: [
      img('box-build', 'saffron-grower-finished-units', 'Finished controller units ready to ship'),
      img('box-build', 'saffron-grower-power-board-in-enclosure', 'A power board fitted in its enclosure'),
      img('box-build', 'larp-armor-boards-boxed-for-delivery', 'Assembled boards boxed for delivery'),
    ],
    figures: [
      { label: 'Scope', value: 'PCBA, enclosure, cable harness, test, packaging and fulfillment' },
      { label: 'Best-fit quantity', value: 'From 1 unit' },
      { label: 'First samples', value: '2 to 3 weeks including parts' },
      { label: 'Production', value: '3 to 6 weeks' },
    ],
    materials: ['PCBA', 'Enclosure', 'Cable harness', 'Firmware loading', 'Functional test', 'Packaging', 'Fulfillment'],
    finishes: [],
    processes: ['Mechanical and electrical assembly', 'Firmware loading', 'Functional testing', 'Packing and fulfillment'],
    bestFor: 'Products that ship complete, tested and packed.',
    files: 'Anything that describes the product: STEP, Gerber ZIP, BOM, drawings, photos. A file is optional; you can describe it.',
    tips: [{ title: 'Share your test plan', text: 'Tell us what a good unit must do. We build the test around it.' }],
    faq: [
      {
        q: 'Can I start with a description only?',
        a: 'Yes. Box build requests can start from a description; an engineer follows up with questions.',
      },
      { q: 'Do you ship to my customers?', a: 'Tell us on the request. Packaging and fulfillment can be part of the quotation.' },
    ],
  },
  {
    slug: 'packaging',
    name: 'Product Packaging',
    short: 'Packaging',
    family: 'packaging',
    quoting: 'engineer',
    tagline: 'Printed mailers, rigid boxes, cartons and inserts.',
    h1: 'Custom product packaging',
    lead: 'Pick a box style, give us the inside size and quantity, attach your artwork if you have it, and choose printing and inserts. We send a quotation and a sample before the run.',
    meta: {
      title: 'Custom Packaging Boxes: Mailers, Rigid Boxes, Inserts | CADLETE Mfg',
      description:
        'Custom printed mailer boxes, rigid two-piece boxes, folding cartons, sleeves and foam or pulp inserts. Request a packaging quote online.',
    },
    hero: img('packaging', 'packaging-boxes', 'Custom printed product packaging'),
    gallery: [
      img('packaging', 'br-scan-retail-boxes-open-row', 'Printed retail boxes for a medical device'),
      img('packaging', 'bottle-holder-die-cut-foam-insert', 'A die-cut foam insert'),
      img('packaging', 'bottle-holder-printed-mailer-front', 'A printed mailer box'),
    ],
    figures: [
      { label: 'Box styles', value: 'Mailer boxes, rigid two-piece boxes, folding cartons, sleeves' },
      { label: 'Best-fit quantity', value: '500 to 50,000 boxes' },
      { label: 'First samples', value: '7 to 10 working days' },
      { label: 'Production', value: '15 to 20 working days' },
    ],
    materials: ['Corrugated E-flute', 'Kraft board', 'SBS board', 'Rigid greyboard'],
    finishes: ['Unprinted', 'Printed outside', 'Printed outside and inside'],
    processes: ['Cardboard inserts', 'Foam inserts', 'Molded pulp inserts', 'Printed cards and thank-you cards'],
    bestFor: 'Retail and shipping boxes for physical products.',
    files: 'Artwork or dieline as PDF, images or DXF. Optional: you can describe the box instead.',
    tips: [{ title: 'Measure the inside', text: 'Give the inside length, width and height your product needs, with any insert.' }],
    faq: [
      { q: 'Do I need artwork to get a quote?', a: 'No. Size, style, material, printing and quantity are enough for a quotation.' },
      { q: 'Will I see a sample?', a: 'Yes. A sample is made for approval before the full run.' },
    ],
  },
];

export const SERVICE_BY_SLUG: Record<string, ServiceContent> = Object.fromEntries(SERVICES.map((s) => [s.slug, s]));

/** Order of the tabs in the homepage quote bar. */
export const QUOTE_TABS = [
  'cnc-machining',
  '3d-printing',
  'sheet-metal-fabrication',
  'laser-cutting',
  'injection-molding',
  'vacuum-casting',
  'die-casting',
  'pcb-fabrication',
  'pcb-assembly',
  'box-build',
  'packaging',
];

/** Facts CADLETE has published and can stand behind. Nothing else goes in trust strips. */
export const FACTS = {
  founded: '2017',
  people: '28+',
  countries: '18+',
  replyPromise: 'We respond to every enquiry within 24 hours.',
  offices: [
    { label: 'Design studio', city: 'Ahmedabad, India' },
    { label: 'Production house', city: 'Rajkot, India' },
    { label: 'European branch', city: 'Ludwigsburg, Germany' },
  ],
  shipping: [
    { value: '18+', label: 'Countries delivered' },
    { value: '900+', label: 'Express air shipments' },
    { value: '36+', label: 'Sea containers (40 ft)' },
  ],
  projects: [
    { value: '30,000+', label: 'Hoofgrids units molded and shipped' },
    { value: '4,000+', label: 'Die-cast handles delivered' },
  ],
  certifications: ['ISO 9001', 'ISO 13485', 'ISO/IEC 27001'],
};

export const DESIGN_SITE = 'https://cadletedesigns.com';
