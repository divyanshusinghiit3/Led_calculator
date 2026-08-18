// LED Module Stock Item - Supports dynamic / variable module sizes
export type ModuleSize = number;

export type StockInventory = Record<ModuleSize, number>;

export const DEFAULT_MODULE_SIZES: ModuleSize[] = [1120, 560, 280, 70];

export const PRESET_SIZE_PROFILES: { name: string; sizes: ModuleSize[] }[] = [
  { name: 'Standard (1120, 560, 280, 70 mm)', sizes: [1120, 560, 280, 70] },
  { name: 'Metric Linear (1200, 600, 300, 100 mm)', sizes: [1200, 600, 300, 100] },
  { name: 'Architectural (1000, 500, 250, 50 mm)', sizes: [1000, 500, 250, 50] },
  { name: 'Compact 24V (560, 280, 140, 70 mm)', sizes: [560, 280, 140, 70] },
];

export type OptimizationMode = 'client-specific' | 'stock-specific';

// Structure representing a single module breakdown candidate for a fixture request
export interface FixtureOption {
  id: string;
  title: string; // e.g., "Closest Match", "Within Profile (≤)", "Extended Profile (≥)"
  modules: { size: ModuleSize; count: number }[];
  totalModulesCount: number;
  totalJointsCount: number;
  moduleSumMm: number;
  endGapMm: number; // Predefined gap per end (default 2mm)
  totalEndGapMm: number; // Total end gap for both sides (2 * endGapMm = 4mm)
  totalJointGapMm: number; // Sum of gaps between modules
  totalGapMm: number; // totalJointGapMm
  gapPerJointMm: number;
  achievedLengthMm: number; // moduleSumMm + totalJointGapMm + totalEndGapMm
  requestedLengthMm: number;
  deltaMm: number; // achievedLengthMm - requestedLengthMm
  isExactMatch: boolean;
  isValidJointGap: boolean;
  
  // Single fixture stock check
  hasEnoughStockForSingle: boolean;
  stockUsedPerFixture: StockInventory;

  // Batch quantity fields
  quantityRequested: number;
  quantityFulfillable: number;
  hasEnoughStockForBatch: boolean;
  batchStockUsed: StockInventory;

  explanation: string;
  hasDanglingStubPrevented?: boolean;
  modeExplanation?: string;
  alternativeBreakdowns?: FixtureOption[];
}

export interface CalculationResult {
  requestedLengthMm: number;
  quantityRequested: number;
  mode: OptimizationMode;
  gapToleranceMm: number;
  endGapMm: number;
  totalEndGapMm: number;
  closest: FixtureOption;
  atOrBelow: FixtureOption;
  atOrAbove: FixtureOption;
  hasValidStockMatch: boolean;
  warningMessage?: string;
}

export interface SessionLogEntry {
  id: string;
  timestamp: string;
  requestedLengthMm: number;
  quantity: number;
  mode: OptimizationMode;
  gapToleranceMm: number;
  endGapMm: number;
  selectedOption: FixtureOption;
  stockBefore: StockInventory;
  stockAfter: StockInventory;
}
