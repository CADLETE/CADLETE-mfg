import { z } from 'zod';

/**
 * Service catalogue: one entry per service line, each with its own intake.
 *
 * Code is the source of truth for structure (formats, questions); the Service
 * table mirrors it (seeded) so admins can deactivate a service and so quote
 * requests have a stable foreign key.
 *
 * How the questions are chosen (see docs/quoting-sop.md):
 *   1. Never ask what the file already tells us (size, volume, layer count).
 *   2. Ask first for what decides the process and the tooling: material,
 *      quantities, volume over the product's life.
 *   3. Only the few answers an estimator cannot work without are required.
 *      Everything else is optional, and wherever an engineer can decide for the
 *      customer the list ends in "Not sure".
 *   4. Every service asks the same short closing questions (documents, date
 *      needed, reference, NDA), so customers learn them once.
 *
 * Copy rule: nothing here promises a turnaround, price or capability the team
 * has not confirmed.
 */

export type FieldType = 'select' | 'multiselect' | 'number' | 'text' | 'textarea' | 'boolean' | 'date';

/** Where a question sits in the form. The apps render one block per section, in this order. */
export const FIELD_SECTIONS = ['essentials', 'tooling', 'finish', 'quality', 'delivery'] as const;
export type FieldSection = (typeof FIELD_SECTIONS)[number];

export interface RequirementField {
  key: string;
  label: string;
  type: FieldType;
  /** Defaults to "essentials". */
  section?: FieldSection;
  options?: string[];
  required?: boolean;
  help?: string;
  unit?: string;
  placeholder?: string;
  min?: number;
  max?: number;
  /** Shown only when another field has one of these values. */
  showIf?: { key: string; equals: string[] };
  /** Hidden when another field has one of these values. */
  hideIf?: { key: string; equals: string[] };
}

export interface ServiceDefinition {
  slug: string;
  name: string;
  category: 'MANUFACTURING' | 'ELECTRONICS' | 'ENGINEERING';
  defaultMode: 'INSTANT' | 'ESTIMATE_REVIEW' | 'MANUAL';
  summary: string;
  /** Registry keys (src/files/registry.ts) the service accepts. */
  acceptedFormats: string[];
  /** Formats that can drive an automatic price, when the service has a pricing module. */
  pricedFormats?: string[];
  /** Is a CAD/PCB file required, or can the request be described instead? */
  fileRequired: boolean;
  /** What the per-part quantity means for this service (default "Quantity"). */
  quantityLabel?: string;
  /** Per-request questions. */
  requirements: RequirementField[];
  sortOrder: number;
}

const SUPPORTING = ['pdf', 'image', 'office-doc', 'video'];

// ---------------------------------------------------------------- shared questions

const tolerance: RequirementField = {
  key: 'tolerance',
  label: 'Tightest tolerance',
  type: 'select',
  section: 'quality',
  options: ['Standard (ISO 2768-m)', 'Fine (ISO 2768-f)', 'Tighter than ±0.05 mm (drawing required)', 'Not sure'],
  help: 'Tighter tolerances need more machine time and inspection, so they cost more. Attach a drawing for anything tighter than standard.',
};

const colour: RequirementField = {
  key: 'colour',
  label: 'Colour',
  type: 'text',
  section: 'finish',
  placeholder: 'For example black, natural, RAL 7016 or Pantone 186 C',
};

const annualVolume = (unit: string): RequirementField => ({
  key: 'annualVolume',
  label: 'Expected annual volume',
  type: 'number',
  required: true,
  min: 1,
  unit,
  help: 'A rough number is enough. Volume decides the tooling and the price per part.',
});

const productLife: RequirementField = {
  key: 'productLife',
  label: 'Total parts over the life of the product',
  type: 'select',
  section: 'tooling',
  options: ['Under 10,000', '10,000 to 100,000', '100,000 to 1 million', 'More than 1 million', 'Not sure'],
  help: 'Decides the tool steel and how long the tool has to last.',
};

/** The closing questions every manufacturing and electronics request shares. */
const PARTS_CLOSING: RequirementField[] = [
  {
    key: 'inspection',
    label: 'Inspection you need',
    type: 'select',
    section: 'quality',
    options: ['Standard check before packing', 'Measured report on a sample of the parts', 'Measured report on every part', 'Not sure'],
    help: 'Tell us what your own quality process asks for. Reports beyond the standard check are quoted as a separate line.',
  },
  {
    key: 'standards',
    label: 'Standards or approvals the parts must meet',
    type: 'text',
    section: 'quality',
    placeholder: 'For example a drawing standard, a material specification or an industry approval',
    help: 'Optional. An engineer confirms in the quotation what we can provide.',
  },
  {
    key: 'documents',
    label: 'Documents you need with the parts',
    type: 'multiselect',
    section: 'quality',
    options: [
      'Certificate of conformance',
      'Material certificate',
      'Dimensional inspection report',
      'First article inspection report',
      'RoHS / REACH declaration',
    ],
    help: 'Leave empty for standard inspection. Reports are quoted as separate lines when they add cost.',
  },
  {
    key: 'neededBy',
    label: 'Date you need the parts',
    type: 'date',
    section: 'delivery',
    help: 'Optional. The date we can meet is confirmed on your quotation.',
  },
  {
    key: 'targetPrice',
    label: 'Target price',
    type: 'text',
    section: 'delivery',
    placeholder: 'For example ₹120 per part at 5,000 parts',
    help: 'Optional. Helps the engineer choose the right process. It is never treated as a quotation.',
  },
  {
    key: 'customerRef',
    label: 'Your reference or PO number',
    type: 'text',
    section: 'delivery',
  },
  {
    key: 'nda',
    label: 'I would like a non-disclosure agreement for this project',
    type: 'boolean',
    section: 'delivery',
    help: 'We send it for signature before discussing your design.',
  },
];

/** The closing questions every design and engineering request shares. */
const DESIGN_CLOSING: RequirementField[] = [
  {
    key: 'timeline',
    label: 'Target timeline',
    type: 'select',
    section: 'delivery',
    options: ['Under 1 month', '1 to 3 months', '3 to 6 months', 'More than 6 months', 'Flexible'],
  },
  {
    key: 'targetPrice',
    label: 'Budget, if you have one',
    type: 'text',
    section: 'delivery',
    help: 'Optional. Helps us propose a scope that fits. It is never treated as a quotation.',
  },
  { key: 'customerRef', label: 'Your reference or PO number', type: 'text', section: 'delivery' },
  {
    key: 'nda',
    label: 'I would like a non-disclosure agreement for this project',
    type: 'boolean',
    section: 'delivery',
    help: 'We send it for signature before discussing your idea.',
  },
];

const designStage: RequirementField = {
  key: 'stage',
  label: 'Where are you now?',
  type: 'select',
  required: true,
  options: ['Just an idea', 'Sketches or references', 'CAD exists', 'A prototype exists', 'Ready for production'],
};

// ---------------------------------------------------------------- the service lines

export const SERVICES: ServiceDefinition[] = [
  {
    slug: '3d-printing',
    name: '3D Printing',
    category: 'MANUFACTURING',
    defaultMode: 'INSTANT',
    summary: 'FDM, SLA and MJF parts for prototypes and short runs, priced from your 3D model.',
    acceptedFormats: ['stl', 'obj', '3mf', 'step', 'iges', 'native-cad', ...SUPPORTING],
    pricedFormats: ['stl', 'obj', '3mf', 'step', 'iges'],
    fileRequired: true,
    requirements: [...PARTS_CLOSING],
    sortOrder: 10,
  },
  {
    slug: 'laser-cutting',
    name: 'Laser Cutting',
    category: 'MANUFACTURING',
    defaultMode: 'INSTANT',
    summary: 'Flat parts cut from sheet metal, priced from your DXF: cut length, pierces and material.',
    acceptedFormats: ['dxf', 'dwg', ...SUPPORTING],
    pricedFormats: ['dxf'],
    fileRequired: true,
    requirements: [...PARTS_CLOSING],
    sortOrder: 20,
  },
  {
    slug: 'cnc-machining',
    name: 'CNC Machining',
    category: 'MANUFACTURING',
    defaultMode: 'ESTIMATE_REVIEW',
    summary: 'Milled and turned parts in metals and engineering plastics. An engineer reviews every CNC quote.',
    acceptedFormats: ['step', 'iges', 'stl', 'native-cad', ...SUPPORTING],
    fileRequired: true,
    requirements: [
      {
        key: 'material',
        label: 'Material',
        type: 'select',
        required: true,
        options: [
          'Aluminium 6061',
          'Aluminium 7075',
          'Stainless steel 304',
          'Stainless steel 316',
          'Mild steel',
          'Brass',
          'POM (Delrin)',
          'Nylon',
          'Other / not sure',
        ],
      },
      {
        key: 'threads',
        label: 'Threaded holes or inserts',
        type: 'boolean',
        help: 'Mark threads on a drawing so they are not missed.',
      },
      {
        key: 'finish',
        label: 'Surface finish',
        type: 'select',
        section: 'finish',
        options: ['As machined', 'Bead blasted', 'Anodised', 'Hard anodised', 'Powder coated', 'Plated', 'Other / not sure'],
      },
      { ...colour, showIf: { key: 'finish', equals: ['Anodised', 'Hard anodised', 'Powder coated'] } },
      tolerance,
      ...PARTS_CLOSING,
    ],
    sortOrder: 40,
  },
  {
    slug: 'sheet-metal-fabrication',
    name: 'Sheet Metal Fabrication',
    category: 'MANUFACTURING',
    defaultMode: 'ESTIMATE_REVIEW',
    summary: 'Bent, welded and finished sheet metal parts and enclosures, reviewed by an engineer.',
    acceptedFormats: ['dxf', 'step', 'iges', 'dwg', 'native-cad', ...SUPPORTING],
    fileRequired: true,
    requirements: [
      {
        key: 'material',
        label: 'Material',
        type: 'select',
        required: true,
        options: ['Mild steel (CRCA)', 'Galvanised steel', 'Stainless steel 304', 'Aluminium 5052', 'Other / not sure'],
      },
      {
        key: 'thicknessMm',
        label: 'Thickness',
        type: 'number',
        unit: 'mm',
        min: 0.3,
        max: 25,
        help: 'Leave empty if your 3D model already has the thickness.',
      },
      {
        key: 'operations',
        label: 'Operations',
        type: 'multiselect',
        options: ['Bending', 'Welding', 'Hardware insertion (PEM)', 'Tapping', 'Countersinking'],
      },
      {
        key: 'finish',
        label: 'Finish',
        type: 'select',
        section: 'finish',
        options: ['None', 'Powder coat', 'Zinc plating', 'Brushed', 'Other / not sure'],
      },
      { ...colour, showIf: { key: 'finish', equals: ['Powder coat'] } },
      ...PARTS_CLOSING,
    ],
    sortOrder: 50,
  },
  {
    slug: 'injection-molding',
    name: 'Injection Molding & Tooling',
    category: 'MANUFACTURING',
    defaultMode: 'ESTIMATE_REVIEW',
    summary: 'Plastic parts and moulds. Tooling and part prices are quoted separately after engineering and DFM review.',
    acceptedFormats: ['step', 'iges', 'stl', 'native-cad', ...SUPPORTING],
    fileRequired: true,
    quantityLabel: 'First order quantity',
    requirements: [
      {
        key: 'scope',
        label: 'What do you need?',
        type: 'select',
        options: ['A new mould and parts', 'Parts from a mould I already have', 'A mould only', 'Not sure'],
        help: 'The mould (tooling) and the moulded parts are always quoted as separate lines.',
      },
      {
        key: 'material',
        label: 'Plastic',
        type: 'select',
        required: true,
        options: ['ABS', 'PP', 'PC', 'PC/ABS', 'Nylon (PA6 / PA66)', 'POM', 'TPE / TPU', 'Other / not sure'],
      },
      { ...annualVolume('parts / year'), help: 'A rough number is enough. Volume decides the mould type and the number of cavities.' },
      {
        key: 'firstOrderQty',
        label: 'First order quantity for the whole job',
        type: 'number',
        min: 1,
        unit: 'parts',
        help: 'Optional if you set a quantity on each part above.',
      },
      {
        key: 'toolingType',
        label: 'Tooling',
        type: 'select',
        section: 'tooling',
        options: ['Prototype / bridge tooling (aluminium)', 'Production tooling (steel)', 'Not sure, recommend one'],
        hideIf: { key: 'scope', equals: ['Parts from a mould I already have'] },
      },
      {
        key: 'cavities',
        label: 'Cavities',
        type: 'select',
        section: 'tooling',
        options: ['1', '2', '4', '8', 'Not sure'],
        help: 'More cavities mean a dearer mould and cheaper parts.',
        hideIf: { key: 'scope', equals: ['Parts from a mould I already have'] },
      },
      { ...productLife, hideIf: { key: 'scope', equals: ['Parts from a mould I already have'] } },
      {
        key: 'existingMould',
        label: 'About your existing mould',
        type: 'textarea',
        section: 'tooling',
        placeholder: 'Mould size, number of cavities, steel, where it is now, and the machine it last ran on',
        showIf: { key: 'scope', equals: ['Parts from a mould I already have'] },
      },
      {
        key: 'finish',
        label: 'Surface finish',
        type: 'select',
        section: 'finish',
        options: ['Polished (SPI A/B)', 'Matte (SPI C/D)', 'Textured (MT / VDI)', 'Not sure'],
      },
      colour,
      {
        key: 'secondary',
        label: 'Secondary operations',
        type: 'multiselect',
        section: 'finish',
        options: ['Threaded inserts', 'Overmolding', 'Pad printing', 'Ultrasonic welding', 'Assembly'],
      },
      {
        key: 'crowdfunding',
        label: 'This is a Kickstarter or crowdfunding product',
        type: 'boolean',
        section: 'delivery',
        help: 'Eligible crowdfunding projects can be considered for low-MOQ production. Confirmed case by case.',
      },
      ...PARTS_CLOSING,
    ],
    sortOrder: 60,
  },
  {
    slug: 'vacuum-casting',
    name: 'Vacuum Casting',
    category: 'MANUFACTURING',
    defaultMode: 'ESTIMATE_REVIEW',
    summary: 'Silicone-mould polyurethane parts for 10 to 100 production-like prototypes.',
    acceptedFormats: ['stl', 'step', 'iges', 'native-cad', ...SUPPORTING],
    fileRequired: true,
    requirements: [
      {
        key: 'material',
        label: 'Material',
        type: 'select',
        required: true,
        options: ['ABS-like PU', 'PP-like PU', 'Rubber-like PU (Shore A)', 'Clear PU', 'Other / not sure'],
      },
      {
        key: 'finish',
        label: 'Finish',
        type: 'select',
        section: 'finish',
        options: ['Matte', 'Glossy', 'Textured', 'Painted', 'Not sure'],
      },
      colour,
      ...PARTS_CLOSING,
    ],
    sortOrder: 70,
  },
  {
    slug: 'die-casting',
    name: 'Die Casting',
    category: 'MANUFACTURING',
    defaultMode: 'ESTIMATE_REVIEW',
    summary: 'Aluminium and zinc die-cast parts with die tooling, machining and finishing, quoted after engineering review.',
    acceptedFormats: ['step', 'iges', 'native-cad', ...SUPPORTING],
    fileRequired: true,
    quantityLabel: 'First order quantity',
    requirements: [
      {
        key: 'alloy',
        label: 'Alloy',
        type: 'select',
        required: true,
        options: ['Aluminium ADC12', 'Aluminium A380', 'Zinc Zamak 3', 'Zinc Zamak 5', 'Not sure'],
      },
      annualVolume('parts / year'),
      productLife,
      {
        key: 'machining',
        label: 'Post-machining required',
        type: 'boolean',
        section: 'finish',
        help: 'For faces, bores or threads that need a tighter tolerance than the casting gives.',
      },
      {
        key: 'finish',
        label: 'Finish',
        type: 'select',
        section: 'finish',
        options: ['As cast', 'Powder coat', 'Plating', 'Anodising (aluminium)', 'Not sure'],
      },
      { ...colour, showIf: { key: 'finish', equals: ['Powder coat', 'Anodising (aluminium)'] } },
      tolerance,
      ...PARTS_CLOSING,
    ],
    sortOrder: 80,
  },
  {
    slug: 'packaging',
    name: 'Product Packaging',
    category: 'MANUFACTURING',
    defaultMode: 'ESTIMATE_REVIEW',
    summary: 'Custom printed boxes and inserts. Tell us the style, size and quantity and attach your artwork.',
    acceptedFormats: ['pdf', 'image', 'dxf', 'office-doc'],
    fileRequired: false,
    requirements: [
      {
        key: 'style',
        label: 'Box style',
        type: 'select',
        required: true,
        options: ['Mailer box', 'Rigid two-piece box', 'Folding carton (tuck end)', 'Sleeve', 'Not sure'],
      },
      {
        key: 'innerSize',
        label: 'Inner size (L x W x H)',
        type: 'text',
        required: true,
        unit: 'mm',
        placeholder: '180 x 120 x 60',
      },
      { key: 'quantity', label: 'Quantity', type: 'number', required: true, min: 1, unit: 'boxes' },
      {
        key: 'material',
        label: 'Material',
        type: 'select',
        options: ['Corrugated (E-flute)', 'Kraft board', 'SBS board', 'Rigid greyboard', 'Not sure'],
      },
      {
        key: 'print',
        label: 'Printing',
        type: 'select',
        section: 'finish',
        options: ['Unprinted', 'Outside only', 'Outside and inside'],
      },
      {
        key: 'inserts',
        label: 'Inserts',
        type: 'select',
        section: 'finish',
        options: ['None', 'Cardboard insert', 'Foam insert', 'Moulded pulp', 'Not sure'],
      },
      ...PARTS_CLOSING.filter((f) => f.key !== 'documents'),
    ],
    sortOrder: 100,
  },
  {
    slug: 'pcb-fabrication',
    name: 'PCB Fabrication',
    category: 'ELECTRONICS',
    defaultMode: 'INSTANT',
    summary: 'Bare boards from your Gerber files. Board size and layer count are read from the files for you to confirm.',
    acceptedFormats: ['gerber-zip', 'gerber-layer', 'excellon', ...SUPPORTING],
    pricedFormats: ['gerber-zip'],
    fileRequired: true,
    quantityLabel: 'Boards',
    requirements: [...PARTS_CLOSING.filter((f) => f.key !== 'documents')],
    sortOrder: 30,
  },
  {
    slug: 'pcb-assembly',
    name: 'PCB Assembly (PCBA)',
    category: 'ELECTRONICS',
    defaultMode: 'ESTIMATE_REVIEW',
    summary: 'SMT and through-hole assembly with component sourcing, programming and testing. BOM reviewed by our electronics team.',
    acceptedFormats: ['gerber-zip', 'spreadsheet', 'excellon', 'gerber-layer', ...SUPPORTING],
    fileRequired: true,
    quantityLabel: 'Boards to assemble',
    requirements: [
      {
        key: 'boards',
        label: 'Bare boards',
        type: 'select',
        options: ['CADLETE makes the boards too', 'I supply the bare boards', 'Not sure'],
      },
      {
        key: 'sourcing',
        label: 'Components',
        type: 'select',
        required: true,
        options: ['Turnkey (CADLETE sources all parts)', 'Consigned (I supply parts)', 'Partial (mix)'],
        help: 'Attach your BOM as a spreadsheet with manufacturer part numbers.',
      },
      { key: 'sides', label: 'Assembly sides', type: 'select', required: true, options: ['Top only', 'Top and bottom'] },
      { key: 'technology', label: 'Technology', type: 'multiselect', options: ['SMT', 'Through-hole', 'BGA / fine pitch'] },
      {
        key: 'programming',
        label: 'Firmware programming',
        type: 'boolean',
        section: 'finish',
        help: 'Attach the firmware file and the programming steps.',
      },
      {
        key: 'testing',
        label: 'Testing',
        type: 'select',
        section: 'quality',
        options: ['Visual / AOI only', 'Functional testing', 'Not sure'],
        help: 'For functional testing, attach the test procedure.',
      },
      {
        key: 'boxBuild',
        label: 'Also need enclosure / box build',
        type: 'boolean',
        section: 'finish',
      },
      ...PARTS_CLOSING,
    ],
    sortOrder: 90,
  },
  {
    slug: 'box-build',
    name: 'Box Build & Assembly',
    category: 'ELECTRONICS',
    defaultMode: 'MANUAL',
    summary: 'Complete electromechanical products: PCBA, wiring, enclosure, firmware, testing and packing.',
    acceptedFormats: ['step', 'iges', 'gerber-zip', 'spreadsheet', 'native-cad', ...SUPPORTING],
    fileRequired: false,
    requirements: [
      {
        key: 'scope',
        label: 'What is included',
        type: 'multiselect',
        options: ['PCBA', 'Enclosure', 'Cable harness', 'Firmware loading', 'Functional test', 'Packaging', 'Fulfilment'],
      },
      {
        key: 'designStatus',
        label: 'How ready is the design?',
        type: 'select',
        options: ['Complete and tested', 'A prototype works, needs production engineering', 'Still being designed', 'Not sure'],
        help: 'Tells us whether to quote the build only, or engineering first.',
      },
      { key: 'firstBuildQty', label: 'First build quantity', type: 'number', min: 1, unit: 'units' },
      { ...annualVolume('units / year'), required: false },
      ...PARTS_CLOSING,
    ],
    sortOrder: 110,
  },
  {
    slug: 'product-development',
    name: 'Complete Product Development',
    category: 'ENGINEERING',
    defaultMode: 'MANUAL',
    summary: 'One team from idea to production: industrial design, mechanical, electronics, firmware, software and manufacturing.',
    acceptedFormats: ['step', 'iges', 'stl', 'dxf', 'native-cad', 'gerber-zip', 'spreadsheet', 'archive', ...SUPPORTING],
    fileRequired: false,
    requirements: [
      designStage,
      {
        key: 'disciplines',
        label: 'What do you need?',
        type: 'multiselect',
        options: ['Industrial design', 'Mechanical design', 'PCB design', 'Firmware', 'App / software', 'Prototyping', 'Manufacturing'],
      },
      ...DESIGN_CLOSING,
    ],
    sortOrder: 120,
  },
  {
    slug: 'mechanical-design',
    name: 'Mechanical & Industrial Design',
    category: 'ENGINEERING',
    defaultMode: 'MANUAL',
    summary: 'Concept, 3D CAD, enclosures, renders and design for manufacturing, ending in manufacture-ready files.',
    acceptedFormats: ['step', 'iges', 'stl', 'dxf', 'native-cad', 'archive', ...SUPPORTING],
    fileRequired: false,
    requirements: [
      designStage,
      {
        key: 'need',
        label: 'What do you need?',
        type: 'multiselect',
        options: [
          'Concept and industrial design',
          '3D CAD modelling',
          'Enclosure design',
          'Design for manufacturing (DFM)',
          'Photorealistic renders',
          '2D drawings',
          'Reverse engineering',
        ],
      },
      {
        key: 'process',
        label: 'How will it be made?',
        type: 'select',
        options: ['Injection molding', 'CNC machining', 'Sheet metal', '3D printing', 'Die casting', 'Not sure'],
        help: 'The design is drawn for the process that will make it.',
      },
      ...DESIGN_CLOSING,
    ],
    sortOrder: 130,
  },
  {
    slug: 'pcb-design',
    name: 'PCB & Electronics Design',
    category: 'ENGINEERING',
    defaultMode: 'MANUAL',
    summary: 'Schematic, PCB layout, component selection and firmware, ending in Gerbers, BOM and assembly files.',
    acceptedFormats: ['gerber-zip', 'spreadsheet', 'step', 'native-cad', 'archive', ...SUPPORTING],
    fileRequired: false,
    requirements: [
      designStage,
      {
        key: 'need',
        label: 'What do you need?',
        type: 'multiselect',
        options: [
          'Schematic design',
          'PCB layout',
          'Component selection and BOM',
          'Firmware',
          'Prototype build and testing',
          'Review of my existing design',
        ],
      },
      {
        key: 'controller',
        label: 'Main controller or platform, if decided',
        type: 'text',
        placeholder: 'For example ESP32, STM32, Raspberry Pi',
      },
      {
        key: 'wireless',
        label: 'Connectivity',
        type: 'multiselect',
        options: ['Bluetooth / BLE', 'Wi-Fi', 'Cellular', 'LoRa', 'GPS', 'None', 'Not sure'],
      },
      { key: 'power', label: 'Power source', type: 'select', options: ['Battery', 'USB', 'Mains (AC)', 'Other / not sure'] },
      {
        key: 'markets',
        label: 'Where will the product be sold?',
        type: 'multiselect',
        options: ['India', 'USA', 'UK', 'European Union', 'Other'],
        help: 'Each market has its own compliance rules, which affect the design.',
      },
      ...DESIGN_CLOSING,
    ],
    sortOrder: 140,
  },
  {
    slug: 'firmware-software',
    name: 'Firmware & Software',
    category: 'ENGINEERING',
    defaultMode: 'MANUAL',
    summary: 'Embedded firmware, mobile apps, web dashboards, back ends and IoT data systems for hardware products.',
    acceptedFormats: ['spreadsheet', 'archive', ...SUPPORTING],
    fileRequired: false,
    requirements: [
      designStage,
      {
        key: 'need',
        label: 'What do you need?',
        type: 'multiselect',
        options: ['Embedded firmware', 'Mobile app', 'Web dashboard', 'Back end and APIs', 'IoT cloud and data'],
      },
      {
        key: 'platform',
        label: 'Hardware or platform it runs on',
        type: 'text',
        placeholder: 'For example ESP32 with BLE, iOS and Android, AWS',
      },
      ...DESIGN_CLOSING,
    ],
    sortOrder: 150,
  },
  {
    slug: 'custom-project',
    name: 'Something else',
    category: 'ENGINEERING',
    defaultMode: 'MANUAL',
    summary: 'Not sure which service fits? Describe the project and an engineer will route it.',
    acceptedFormats: [
      'step',
      'iges',
      'stl',
      'obj',
      '3mf',
      'dxf',
      'dwg',
      'native-cad',
      'gerber-zip',
      'spreadsheet',
      'archive',
      ...SUPPORTING,
    ],
    fileRequired: false,
    requirements: [...DESIGN_CLOSING.filter((f) => f.key !== 'timeline')],
    sortOrder: 160,
  },
];

export function serviceDefinition(slug: string): ServiceDefinition | undefined {
  return SERVICES.find((s) => s.slug === slug);
}

/** Fields the customer can actually see, given the answers so far. */
export function visibleFields(fields: RequirementField[], answers: Record<string, unknown>): RequirementField[] {
  const matches = (rule: { key: string; equals: string[] }) => rule.equals.includes(String(answers[rule.key] ?? ''));
  return fields.filter((f) => (!f.showIf || matches(f.showIf)) && !(f.hideIf && matches(f.hideIf)));
}

/** Builds a Zod schema from requirement fields so answers are validated server side. */
export function requirementsSchema(fields: RequirementField[]) {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const f of fields) {
    let s: z.ZodTypeAny;
    switch (f.type) {
      case 'select':
        s = z.enum(f.options as [string, ...string[]]);
        break;
      case 'multiselect':
        s = z.array(z.enum(f.options as [string, ...string[]])).max(f.options!.length);
        break;
      case 'number': {
        let n = z.number().finite();
        if (f.min !== undefined) n = n.min(f.min);
        if (f.max !== undefined) n = n.max(f.max);
        s = n;
        break;
      }
      case 'boolean':
        s = z.boolean();
        break;
      case 'date':
        s = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date.');
        break;
      case 'textarea':
        s = z.string().trim().max(4000);
        break;
      default:
        s = z.string().trim().max(300);
    }
    shape[f.key] = f.required ? s : s.optional();
  }
  return z.object(shape).strict();
}

/**
 * Checks a request's answers against its service's intake. Answers to
 * questions that are hidden by the other answers are ignored, not rejected.
 */
export function validateRequirements(def: ServiceDefinition, answers: Record<string, unknown>) {
  const shown = visibleFields(def.requirements, answers);
  const relevant = Object.fromEntries(Object.entries(answers).filter(([k, v]) => v !== null && v !== '' && shown.some((f) => f.key === k)));
  return requirementsSchema(shown).safeParse(relevant);
}
