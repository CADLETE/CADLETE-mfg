/**
 * DEMONSTRATION PRICING DATA. NOT CADLETE'S REAL RATES.
 *
 * Placeholder numbers (INR) so the instant-quote flow can be developed and
 * tested end to end. They are seeded only into non-production databases as
 * versions flagged `isDemo: true`, which the engine refuses unless
 * ALLOW_DEMO_PRICING=true, and config refuses that flag in production.
 * Real rates are entered by an admin in the pricing console and published
 * as a new, non-demo version.
 */
import type { ThreeDParams } from './services/three-d-printing';
import type { LaserParams } from './services/laser-cutting';
import type { PcbParams } from './services/pcb-fabrication';

export const demoThreeD: ThreeDParams = {
  technologies: [
    {
      code: 'FDM',
      name: 'FDM',
      description: 'Fused deposition modelling. Economical functional prototypes and fixtures.',
      enabled: true,
      machineRatePerHour: 250,
      setupFeePerPart: 150,
      buildVolumeMm: [250, 210, 210],
      depositionRateCm3PerHour: 15,
      supportFactor: 0.15,
      wasteFactor: 0.05,
      postProcessPerPart: 40,
      postProcessPerCm2: 0.15,
      minFeatureMm: 0.8,
      modelConfidence: 85,
      layerOptions: [
        { code: 'standard', name: 'Standard', layerHeightMm: 0.2, timeFactor: 1 },
        { code: 'fine', name: 'Fine', layerHeightMm: 0.12, timeFactor: 1.6 },
      ],
    },
    {
      code: 'SLA',
      name: 'SLA',
      description: 'Resin printing with smooth surfaces and fine detail for visual models.',
      enabled: true,
      machineRatePerHour: 450,
      setupFeePerPart: 200,
      buildVolumeMm: [145, 145, 175],
      layerSeconds: 10,
      platformAreaCm2: 210,
      supportFactor: 0.2,
      wasteFactor: 0.1,
      postProcessPerPart: 120,
      postProcessPerCm2: 0.4,
      minFeatureMm: 0.3,
      modelConfidence: 80,
      layerOptions: [
        { code: 'standard', name: 'Standard', layerHeightMm: 0.05, timeFactor: 1 },
        { code: 'fine', name: 'Fine', layerHeightMm: 0.025, timeFactor: 2 },
      ],
    },
    {
      code: 'MJF',
      name: 'MJF',
      description: 'Multi Jet Fusion nylon parts. Strong, isotropic and good for short production runs.',
      enabled: true,
      machineRatePerHour: 0,
      setupFeePerPart: 200,
      buildVolumeMm: [380, 284, 380],
      bedCostPerBboxCm3: 0.9,
      supportFactor: 0,
      wasteFactor: 0.2,
      postProcessPerPart: 60,
      postProcessPerCm2: 0.2,
      minFeatureMm: 0.7,
      modelConfidence: 80,
      layerOptions: [{ code: 'standard', name: 'Standard', layerHeightMm: 0.08, timeFactor: 1 }],
    },
  ],
  materials: [
    {
      code: 'PLA',
      name: 'PLA',
      technology: 'FDM',
      densityGPerCm3: 1.24,
      pricePerKg: 1200,
      colors: ['Black', 'White', 'Grey', 'Red'],
      enabled: true,
    },
    {
      code: 'PETG',
      name: 'PETG',
      technology: 'FDM',
      densityGPerCm3: 1.27,
      pricePerKg: 1500,
      colors: ['Black', 'White', 'Clear'],
      enabled: true,
    },
    { code: 'ABS', name: 'ABS', technology: 'FDM', densityGPerCm3: 1.04, pricePerKg: 1600, colors: ['Black', 'White'], enabled: true },
    {
      code: 'RESIN_STD',
      name: 'Standard resin',
      technology: 'SLA',
      densityGPerCm3: 1.15,
      pricePerKg: 6000,
      colors: ['Grey', 'White', 'Black'],
      enabled: true,
    },
    {
      code: 'RESIN_TOUGH',
      name: 'Tough resin',
      technology: 'SLA',
      densityGPerCm3: 1.18,
      pricePerKg: 9000,
      colors: ['Grey'],
      enabled: true,
    },
    {
      code: 'PA12',
      name: 'Nylon PA12',
      technology: 'MJF',
      densityGPerCm3: 1.01,
      pricePerKg: 7000,
      colors: ['Grey', 'Black (dyed)'],
      enabled: true,
    },
  ],
  fdmShellFraction: 0.35,
  infillOptions: [
    { code: '20', name: '20% (light)', fraction: 0.2 },
    { code: '50', name: '50% (strong)', fraction: 0.5 },
    { code: '100', name: '100% (solid)', fraction: 1 },
  ],
  finishes: [
    { code: 'standard', name: 'Standard (supports removed)', technologies: ['FDM', 'SLA', 'MJF'], perPart: 0, perCm2: 0 },
    { code: 'sanded', name: 'Sanded', technologies: ['FDM', 'SLA'], perPart: 150, perCm2: 0.5 },
    { code: 'painted', name: 'Primed and painted', technologies: ['FDM', 'SLA', 'MJF'], perPart: 400, perCm2: 2 },
  ],
  qcPerPart: 20,
  marginPct: 35,
  minimumPartPrice: 150,
  minimumOrderValue: 1000,
  quantityDiscounts: [
    { minQty: 10, pct: 5 },
    { minQty: 50, pct: 10 },
    { minQty: 100, pct: 15 },
  ],
  leadTimes: [
    { code: 'standard', name: 'Standard', days: 7, multiplier: 1 },
    { code: 'express', name: 'Express', days: 3, multiplier: 1.4 },
  ],
  instantMaxOrderValue: 50000,
  instantMinConfidence: 80,
  estimateRangePct: 15,
  validityDays: 30,
};

const steel = (mm: number, price: number, speed: number, pierce: number) => ({
  mm,
  sheetPricePerM2: price,
  cutSpeedMmPerMin: speed,
  pierceSeconds: pierce,
  minHoleFactor: 1,
});

export const demoLaser: LaserParams = {
  materials: [
    {
      code: 'MS_CRCA',
      name: 'Mild steel (CRCA)',
      enabled: true,
      thicknesses: [steel(1, 600, 6000, 0.5), steel(1.5, 900, 4500, 0.7), steel(2, 1200, 3500, 1), steel(3, 1800, 2500, 1.5)],
    },
    {
      code: 'SS304',
      name: 'Stainless steel 304',
      enabled: true,
      thicknesses: [steel(1, 2000, 5000, 0.6), steel(1.5, 3000, 3800, 0.8), steel(2, 4000, 3000, 1.1)],
    },
    {
      code: 'AL5052',
      name: 'Aluminium 5052',
      enabled: true,
      thicknesses: [steel(1, 1500, 7000, 0.5), steel(2, 3000, 4500, 0.9), steel(3, 4500, 3000, 1.3)],
    },
  ],
  machineRatePerHour: 1500,
  setupFeePerPart: 300,
  handlingPerPart: 10,
  edgeMarginMm: 5,
  sheetUtilization: 0.75,
  maxPartMm: [2500, 1250],
  minPartMm: 5,
  finishes: [
    { code: 'none', name: 'No finish (raw)', perM2: 0, perPart: 0 },
    { code: 'powder', name: 'Powder coat', perM2: 450, perPart: 20 },
    { code: 'zinc', name: 'Zinc plating', perM2: 300, perPart: 10 },
  ],
  deburrPerPart: 10,
  deburrPerMetre: 8,
  modelConfidence: 85,
  marginPct: 30,
  minimumPartPrice: 50,
  minimumOrderValue: 1500,
  quantityDiscounts: [
    { minQty: 25, pct: 5 },
    { minQty: 100, pct: 10 },
    { minQty: 500, pct: 15 },
  ],
  leadTimes: [
    { code: 'standard', name: 'Standard', days: 6, multiplier: 1 },
    { code: 'express', name: 'Express', days: 3, multiplier: 1.35 },
  ],
  instantMaxOrderValue: 75000,
  instantMinConfidence: 80,
  estimateRangePct: 15,
  validityDays: 30,
};

export const demoPcb: PcbParams = {
  layerOptions: [
    { layers: 1, pricePerCm2: 0.12, setupFee: 800, extraDays: 0, enabled: true },
    { layers: 2, pricePerCm2: 0.15, setupFee: 1000, extraDays: 0, enabled: true },
    { layers: 4, pricePerCm2: 0.45, setupFee: 3500, extraDays: 2, enabled: true },
    { layers: 6, pricePerCm2: 0.85, setupFee: 6000, extraDays: 4, enabled: true },
  ],
  thicknesses: [
    { mm: 0.8, multiplier: 1, layers: [1, 2, 4] },
    { mm: 1.0, multiplier: 1, layers: [1, 2, 4] },
    { mm: 1.2, multiplier: 1, layers: [1, 2, 4, 6] },
    { mm: 1.6, multiplier: 1, layers: [1, 2, 4, 6] },
    { mm: 2.0, multiplier: 1.15, layers: [2, 4, 6] },
  ],
  copperWeights: [
    { oz: 1, multiplier: 1 },
    { oz: 2, multiplier: 1.35 },
  ],
  surfaceFinishes: [
    { code: 'HASL', name: 'HASL (with lead)', perCm2: 0, setupFee: 0 },
    { code: 'LF_HASL', name: 'Lead-free HASL', perCm2: 0.02, setupFee: 200 },
    { code: 'ENIG', name: 'ENIG', perCm2: 0.08, setupFee: 600 },
    { code: 'OSP', name: 'OSP', perCm2: 0.01, setupFee: 0 },
  ],
  solderMaskColors: [
    { code: 'green', name: 'Green', multiplier: 1 },
    { code: 'black', name: 'Black', multiplier: 1.05 },
    { code: 'white', name: 'White', multiplier: 1.05 },
    { code: 'blue', name: 'Blue', multiplier: 1.05 },
    { code: 'red', name: 'Red', multiplier: 1.05 },
  ],
  silkscreenColors: [
    { code: 'white', name: 'White' },
    { code: 'black', name: 'Black' },
  ],
  electricalTestPerBoard: 5,
  minBoardMm: 10,
  maxBoardMm: [500, 400],
  minimumFabPerDesign: 1500,
  modelConfidence: 90,
  marginPct: 30,
  minimumPartPrice: 0,
  minimumOrderValue: 1500,
  quantityDiscounts: [
    { minQty: 10, pct: 5 },
    { minQty: 50, pct: 10 },
    { minQty: 100, pct: 15 },
  ],
  leadTimes: [
    { code: 'standard', name: 'Standard', days: 7, multiplier: 1 },
    { code: 'express', name: 'Express', days: 4, multiplier: 1.5 },
  ],
  instantMaxOrderValue: 100000,
  instantMinConfidence: 80,
  estimateRangePct: 10,
  validityDays: 30,
};

export const DEMO_PARAMS: Record<string, unknown> = {
  '3d-printing': demoThreeD,
  'laser-cutting': demoLaser,
  'pcb-fabrication': demoPcb,
};
