// LED Module Stock Item - Supports dynamic / variable module sizes
export type ModuleSize = number;

export type StockInventory = Record<ModuleSize, number>;

export const DEFAULT_MODULE_SIZES: ModuleSize[] = [1120, 560, 280, 70];

export const MAX_EXTRUSION_LENGTH_MM = 100000; // 100,000 mm (100 meters) safe maximum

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
  minAchievableMm: number; // moduleSumMm + totalEndGapMm (0mm joint gaps)
  maxAchievableMm: number; // moduleSumMm + totalEndGapMm + totalJointsCount * maxGapMm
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
  isCanonical?: boolean;
  rank?: number;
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
  allCombinations?: FixtureOption[];
}

/** Compact catalog/custom LED identity stored with a dispatch entry. */
export interface LedSpecSnapshot {
  partNumber: string;
  name: string;
  voltageV: number | null;
  driveType: DriveType;
  operatingCurrent_mA?: number | null;
  ratedPower: number | null;
  powerUnit: 'W/m' | 'W/pc' | null;
}

export interface SessionLogEntry {
  id: string;
  itemNumber?: number;
  /** Which workspace created this dispatch row. Older entries are treated as basic LED runs. */
  source?: 'led' | 'driver';
  ledSpec?: LedSpecSnapshot;
  timestamp: string;
  drawingNo: string;
  cct: string;
  cri: string;
  requestedLengthMm: number;
  quantity: number;
  mode: OptimizationMode;
  gapToleranceMm: number;
  endGapMm: number;
  selectedOption: FixtureOption;
  stockBefore: StockInventory;
  stockAfter: StockInventory;
  selectedDriverPartNumber?: string;
  selectedDriverName?: string;
  selectedDriverLoadPercent?: number;
  selectedDriverQty?: number;
  driverCalculation?: DriverCurrentCalculation;
  splitInfo?: string;
  driverCombo?: SelectedComboSnapshot;
}

// ─── LED Profile & Driver Finder Constants ─────────────────────────

export const LOAD_CC_MAX = 100;
export const LOAD_CV_MAX = 100;
export const COMFORTABLE_LOAD_MAX = 90;
export const MAX_DRIVERS = 6;
export const V_MARGIN = 0.05; // 5%
export const FIXED_I_TOL = 0.05; // 5%
export const CLEARANCE_MM = 0;
export const END_ALLOWANCE_MM = 5; // 5 mm per fixture end

export const LOAD_MAX = {
  CC: LOAD_CC_MAX,
  CV: LOAD_CV_MAX,
} as const;

export const CC_MAX_LOADING = 1.0; // 100% max driver loading for CC
export const CV_MAX_LOADING = 1.0; // 100% hard limit for CV (>90% labeled tight)

export type DriveType = 'CC' | 'CV';
export type ControlType = 'Any' | 'Non-Dim' | 'DALI' | 'DALI DT8' | '1-10V' | 'Phase-cut' | 'Casambi';
export type DimmingPreference = 'Not needed' | 'Non-Dim' | 'DALI' | 'DALI DT8' | '1-10V' | 'Phase-cut' | 'Casambi' | 'Any control';
export type FlickerType = 'flicker' | 'flicker-free';
export type FlickerPreference = 'Any' | 'Flicker-free' | 'Flicker';

/** DALI / DALI DT8 are always flicker-free; the UI must not offer a choice. */
export const DALI_DIMMING_PROTOCOLS: readonly DimmingPreference[] = ['DALI', 'DALI DT8'];
export const DALI_FLICKER_PREFERENCE: FlickerPreference = 'Flicker-free';
export function isDaliDimming(value: DimmingPreference | string | null | undefined): boolean {
  return value === 'DALI' || value === 'DALI DT8';
}
export type SelvType = 'Any' | 'SELV' | 'Non-SELV';
export type LengthBasis = 'led' | 'fixture';
export type RatingUnit = 'W/m' | 'mA/m';

// ─── v5: Calculation Invariants & Group Models ──────────────────────

export interface CalculationPiece {
  partNumber: string;
  name: string;
  lengthMm: number;
  ratedV: number;
  ratedW: number;
  ratedMa: number;
  isCutPiece: boolean;
  count: number;
  cct: string;
}

export interface DriverGroupRequirements {
  groupIndex: number;
  groupName: string;
  pieces: CalculationPiece[];
  lengthMm: number;
  voltageV: number;
  voltageVHi?: number;
  currentNeed_mA: number;
  currentRated_mA: number;
  powerNeed_W: number;
  powerRated_W: number;
}

export type BindingPowerConstraint = 'drive_level' | 'rated_limit' | 'power_cap' | 'cob_derate';

/** COB operating-current rule trace: I_op = I x PF, kept at full precision. */
export interface CobCurrentTrace {
  nameplateW: number; // datasheet W/piece
  nameplateMa: number; // round(nameplateW / V x 1000)
  baseMa: number; // current from the drive power before the PF (typed level or nameplate)
  powerFactor: number; // 0.85
  rawMa: number; // baseMa x powerFactor
  stepMa: number; // 0 = exact, the driver grid resolves the setpoint later
  operatingMa: number; // exact LED-side current the driver must deliver
  ceilingMa: number; // house-rule maximum = nameplateMa x PF
}

export interface CalculationTrace {
  lRequested: number;
  lUsed: number;
  overrunMm: number;
  pieces: CalculationPiece[];
  pRatedTotal_W: number;
  iRatedTotal_mA: number;
  operatingVoltage_V: number;
  topology: Topology;
  driveLevelValue: number;
  driveLevelUnit: 'W/m' | '%';
  pDrive_W: number;
  pCap_W: number | null;
  pEff_W: number;
  bindingConstraint: BindingPowerConstraint;
  kScale: number;
  iNeed_mA: number;
  nDrivers: number;
  groups: DriverGroupRequirements[];
  invariantsPassed: boolean;
  invariantErrors: string[];
  cobCurrent?: CobCurrentTrace;
}

// ─── v4: INVENTORY SETUP & ARRANGEMENT MODELS ──────────────────────

export type ArrangementMode = 'FIXED' | 'MODULAR' | 'MODULAR+CUT' | 'CUT-TO-LENGTH';
export type Topology = 'parallel-add' | 'series-add' | 'single';
export type LedSourceType = 'COB' | 'BOARD' | 'STRIP' | 'CUSTOM';
export type V4LedStatus = 'ok' | 'needs_data';
export type LedPowerBasis = 'per_m' | 'per_piece' | 'unknown';

export interface CctVariant {
  partNumber: string;
  name: string;
  cct: string;
  usedIn?: string | null;
}

export interface LedSpec {
  partNumber: string;
  name: string;
  source: LedSourceType;
  driveType: DriveType;
  status: V4LedStatus;
  needsField: 'power' | 'voltage' | null;
  workbookFamily?: number | null;
  voltage: {
    vLo: number | null;
    vHi: number | null;
    isRange: boolean;
    display: string;
  };
  power: {
    wPerM: number | null;
    wPiece: number | null;
    powerBasis: LedPowerBasis;
    ratedPower: number | null;
  };
  ratedCurrent_mA: number | null;
  /** COB only: (W / V) x 0.85 PF snapped to 50 mA; null for other sources. */
  operatingCurrent_mA?: number | null;
  dimensions: {
    lengthMm: number | null;
    widthMm: number | null;
    isDiameter: boolean;
  };
  strings: {
    code: string | null;
    stringPitchMm: number | null;
  };
  cutting: {
    sheetCutPitchMm: number | null;
    usedCutPitchMm: number | null;
    isMissing: boolean;
  };
  arrangementMode: ArrangementMode;
  topology: Topology;
  isTunable: boolean;
  usedInRaw: string | null;
  cctVariants: CctVariant[];
  flags: string[];
}

export interface LedSpecGroup {
  specId: string;
  specName: string;
  source: LedSourceType;
  primaryPartNumber: string;
  memberPartNumbers: string[];
  voltageV: number | null;
  voltageDisplay: string;
  power: {
    wPerM: number | null;
    wPiece: number | null;
    powerBasis: LedPowerBasis;
    ratedPower: number | null;
  };
  driveType: DriveType;
  status: V4LedStatus;
  needsField?: 'power' | 'voltage' | null;
  arrangementMode: ArrangementMode;
  topology: Topology;
  cctOptions: string[];
  cctPartMap: Record<string, string>;
  usedInRaw?: string | null;
}

export interface LedSubpart {
  lengthMm: number;
  partNumber: string;
  specId: string;
  voltageV?: number;
  wPerM?: number;
  wPiece?: number;
  ratedMa?: number;
}

export interface LedFamily {
  familyId: string;
  familyName: string;
  source: LedSourceType;
  arrangementMode: ArrangementMode;
  topology: Topology;
  subparts: LedSubpart[];
}

export interface InventoryOverride {
  arrangementMode?: ArrangementMode;
  topology?: Topology;
  cutPitchMm?: number | null;
  voltageV?: number;
  wPerM?: number;
  wPiece?: number;
  allowedProfiles?: string[];
}

export type InventoryOverridesMap = Record<string, InventoryOverride>;

// Subparts BOM Item for an arrangement
export interface SubpartBOMItem {
  partNumber: string;
  name: string;
  lengthMm: number;
  count: number;
  cct: string;
  isCutPiece: boolean;
  cutFromLengthMm?: number;
  stringCount?: number;
}

export interface ArrangementResult {
  targetLengthMm: number;
  achievedLengthMm: number;
  overrunMm: number;
  arrangementMode: ArrangementMode;
  topology: Topology;
  subparts: SubpartBOMItem[];
  totalStrings?: number;
  voltageV: number;
  voltageVHi?: number;
  current_mA: number;
  power_W: number;
  minDriverRating_W: number;
  driveLevel_W: number; // effective applied W/m
  ratedLevel_W: number; // datasheet max W/m
  isOverrunRoundedDown?: boolean;
  warnings: string[];
  isMissingCutPitch: boolean;
  cutPitchMm?: number | null;
  selectedCct: string;
  calculationTrace?: CalculationTrace;
}

// ─── Legacy LedItem for backward compatibility ─────────────────────
export type LedStatus = 'ok' | 'needs_confirm' | 'excluded';

export interface LedItem {
  id: string;
  name: string;
  source: LedSourceType;
  driveType: DriveType;
  voltage: {
    vLo: number;
    vHi: number;
    isRange: boolean;
    display: string;
  };
  wPerM: number | null;
  wPiece: number | null;
  lengthMm: number | null;
  widthMm: number | null;
  powerBasis: LedPowerBasis;
  status: LedStatus;
  maxRating_mA: number | null;
  cuttingLength_mm: number | null;
  flags: string[];
}

// ─── Profile Catalog Item & Driver Placement ───────────────────────

export type DriverLocationMode = 'Auto' | 'Integral' | 'Remote';
export type EffectiveDriverLocation = 'Integral' | 'Remote' | 'unknown';

export interface ProfileItem {
  id: string;
  name: string;
  category: string;
  type: string | null;
  mounting: string | null;
  crossSectionWidth: string | null;
  crossSectionHeight: string | null;
  spaceRaw: string | null;
  space: number[] | null;
  spaceType: '2d' | '3d' | null;
  bodySpaceRaw?: string | null;
  bodySpace?: number[] | null;
  bodySpaceType?: '2d' | '3d' | null;
  placement: string | null;
  effectiveLocation: EffectiveDriverLocation;
  locationInferred?: boolean;
  notes: string | null;
}

export interface LedProfile {
  name: string;
  // v5 Inventory & Catalog Selection Flow: Source -> VOLTAGE -> Family -> Spec -> CCT
  ledTypeMode: 'catalog' | 'custom';
  selectedSource?: LedSourceType | 'ALL';
  selectedVoltageFilter?: number | null; // Chip filter for distinct V
  selectedFamilyId?: string | null;
  selectedCatalogGroupId?: string | null;
  selectedSpecId?: string | null;
  selectedCct?: string;

  // Power & Drive Inputs
  driveLevel?: number; // User selected W/m or W/piece up to rated
  driveLevelUnit?: 'W/m' | '%';
  driveLevelPercent?: number; // e.g. 100%
  maxAllowedPower_W?: number | null; // Drive level (W/m): LED power density; total power and current scale with LED length
  /** Optional total fixture max power cap P_cap (W). Reduces P_design = min(P_calc, P_cap). */
  powerCapW?: number | null;
  dimmingPreference?: DimmingPreference; // 'Non-Dim' | 'DALI' | 'DALI DT8' | '1-10V' | 'Phase-cut' | 'Casambi' | 'Any control'
  /** Allow dimmable drivers when Non-Dim is selected. */
  allowDimmableForNonDim?: boolean;
  flickerPreference?: FlickerPreference;
  /** Whether the fixture is explicitly a Track luminaire (unlocks Track / Constant Current drivers). */
  isTrackFixture?: boolean;

  // v3 Compatibility fields
  selectedLedId: string | null;
  selectedLed?: LedItem | null;
  selectedProfileId: string;
  selectedProfile?: ProfileItem | null;
  driverLocation: DriverLocationMode; // Auto | Integral | Remote
  manualSpaceW: number | null;
  manualSpaceH: number | null;
  manualSpaceD: number | null;
  /** Optional installation clearance subtracted from profile width, height, and usable length (mm). */
  clearanceMm?: number | null;
  customPieceLengthMm?: number | null;

  // Electrical parameters
  voltageV: number;
  voltageVHi?: number;
  voltageOverrideV?: number | null;
  ratingUnit: RatingUnit;
  ratingValue: number;
  powerDensityWm: number;
  driveType: DriveType;
  controlType: ControlType;
  selv: SelvType;
  inStockOnly: boolean;
  lengthBasis: LengthBasis;
  roundDownOverrun?: boolean;
  maxLoadingPercent?: number;
}

export interface NamedLedProfile extends LedProfile {
  id: string;
  updatedAt: string;
}

export interface DriverMasterItem {
  shortName?: string;
  id?: string;
  partNumber: string;
  familyNumber?: number | null;
  driverName: string;
  dimensionRaw?: string | null;
  dimensions?: string | null;
  length: number | null;
  width: number | null;
  height: number | null;
  diameter?: number | null;
  isRound: boolean;
  sizeKnown: boolean;
  sortedDims: number[] | null;
  volumeMm3: number | null;
  dimensionLength?: number | null;
  dimensionWidth?: number | null;
  dimensionHeight?: number | null;
  controlType: string | null;
  selv: string | null;
  application: string | null;
  rawApplication?: string;
  isCV?: boolean;
  isTrackDriver?: boolean;
  isTwoChannel?: boolean;
  voltageMin: number | null;
  voltageMax: number | null;
  voltageRaw: string | null;
  currentMax: number | null;
  currentMin: number | null;
  currentMaxRaw?: string | null;
  currentMinRaw?: string | null;
  currentStepsMa?: number[] | null;
  currentStepRaw?: string | null;
  flicker?: FlickerType | null;
  flickerRaw?: string | null;
  ratedPower: number | null;
  ratedPowerRaw?: string | null;
  /** P_max = min(RATED POWER, Imax * Vhi / 1000). */
  effectiveMaxPowerW?: number | null;
  /** Quarantined or flagged row excluded from auto-selection. */
  isQuarantined?: boolean;
  quarantineReasons?: string[];
  isFixedSingleVoltageCC?: boolean;
  efficiency: number | null;
  stock: number | null;
  /** Quantity currently held by other users / devices (team stock sync). */
  reservedQty?: number | null;
  /** On-hand minus reservations held by other users. */
  availableStock?: number | null;
  /** Quantity this device/user has reserved for the current project. */
  ownReservedQty?: number | null;
  minStockLevel?: number | null;
  stockLocation?: string | null;
  stockUnit?: string | null;
  stockUpdatedOn?: string | null;
  stockNotes?: string | null;
  dataSource: string | null;
  flags: string[];
}

export interface DriverComboMember {
  driver: DriverMasterItem;
  count: number;
  stockNeed: number;
  stockAvailable: number | null;
}

export interface DriverComboUnit {
  partNumber: string;
  sectionLabel: string;
  sectionMm: number;
  sectionPieces: { label: string; lengthMm: number; count: number }[];
  /** Exact LED section current demand (unrounded). */
  needMa: number;
  /** Actual driver setting for this section (next valid programming step). */
  setMa: number;
  /** LED section rated current ceiling used for the setpoint check. */
  ratedMa?: number;
  loadPercent: number;
  /** How far the actual setpoint is above the exact section demand. */
  overshootPercent?: number;
}

export interface DriverCombo {
  id: string;
  familyKey: string;
  familyLabel: string;
  controlType: string;
  members: DriverComboMember[];
  units: DriverComboUnit[];
  driverCount: number;
  distinctModels: number;
  ratedPowerTotal_W: number;
  baselineRatedW: number | null;
  savingsW: number | null;
  savingsPercent: number | null;
  worstLoadPercent: number;
  loadSpreadPercent: number;
  avgEfficiency: number | null;
  stockOk: boolean;
  /** Exact sum of the section current demands (mA). */
  totalNeed_mA: number;
  /** Sum of actual driver settings (mA). */
  totalSet_mA: number;
  /** Sum of the LED section rated current ceilings (mA). */
  totalRated_mA: number;
  /** True when any section setpoint is above its LED section rated current. */
  hasSetpointOverdrive?: boolean;
  /** Voltage edge warnings for drivers whose minimum output voltage is at/near the LED voltage. */
  voltageWarnings?: string[];
  isUnverified?: boolean;
  unverifiedReasons?: string[];
  fitSentence: string;
}

export interface SelectedComboSnapshot {
  id: string;
  familyLabel: string;
  controlType: string;
  driverCount: number;
  ratedPowerTotal_W: number;
  worstLoadPercent: number;
  members: { partNumber: string; count: number; setMa: number; sectionLabel: string }[];
  /** One entry per physical driver section, kept for per-section export/setpoints. */
  units?: {
    partNumber: string;
    sectionLabel: string;
    lengthMm: number;
    setMa: number;
    needMa?: number;
    loadPercent: number;
  }[];
}

export interface DriverCurrentCalculation {
  lengthMm: number;
  lengthM: number;
  lengthBasis: LengthBasis;
  voltageV: number;
  ratingUnit: RatingUnit;
  ratingValue: number;
  powerDensityWm: number;
  currentPerM: number;
  totalCurrent_mA: number;
  /** Full floating-point current requirement I_req = P_design / V_led * 1000. */
  exactCurrent_mA?: number;
  totalPower_W: number;
  /** Uncapped power P_calc = (length_mm / 1000) * W_per_m. */
  calculatedPower_W?: number;
  /** Capped design power P_design = min(P_calc, P_cap). */
  designPower_W?: number;
  /**
   * LED nameplate power for the calculated length (before any drive-level
   * reduction). Used as the current ceiling for programmable drivers so a
   * dimmed fixture keeps its full rated current headroom.
   */
  ratedPower_W?: number | null;
  powerCapW?: number | null;
  /** Percentage of calculated power at which LED is driven when P_cap < P_calc. */
  driveReductionPercent?: number | null;
  minDriverRating_W: number;
  maxLoadingPercent: number;
}

export interface DriverRuleEvaluation {
  rule: string;
  passed: boolean;
  message: string;
}

export interface DriverDataWarning {
  partNumber: string;
  driverName: string;
  kind: 'quarantined_power' | 'flagged_cc_fixed_v' | 'track_only' | 'unknown_stock';
  message: string;
  autoSelectExcluded: boolean;
}

export interface SingleFilterRelaxation {
  filterId:
    | 'control'
    | 'allowDimmable'
    | 'stock'
    | 'selv'
    | 'flicker'
    | 'size'
    | 'track'
    | 'powerCap';
  label: string;
  description: string;
  matchingCount: number;
  examplePartNumber: string | null;
}

export interface DriverCatalogValidation {
  totalDrivers: number;
  missingFamilyCount: number;
  missingVoltageCount: number;
  missingPowerCount: number;
  missingImaxCount: number;
  isValid: boolean;
  errors: string[];
}

export interface DriverMatchCandidate {
  driver: DriverMasterItem;
  loadPercent: number;
  effectiveMaxPowerW?: number;
  isTightLoad?: boolean;
  loadTier?: 'comfortable' | 'tight';
  isWithinLoad: boolean;
  isAtEdgeCurrent: boolean;
  stockTier: 'healthy' | 'low' | 'unlisted' | 'shortage';
  fitSentence: string;
  notes: string[];
  flags: string[];
  fitsProfile: boolean;
  sizeChecked?: boolean;
  spaceUsedPercent: number | null;
  sizeReason: string | null;
  // v5 group-specific properties
  candidateGroups?: {
    groupIndex: number;
    voltageV: number;
    currentNeed_mA: number;
    setMa: number;
    loadPercent: number;
    isWithinLoad: boolean;
    vPassed: boolean;
    iPassed: boolean;
    loadPassed: boolean;
  }[];
  efficiency?: number | null;
  isProgrammable?: boolean;
  isFixedCurrent?: boolean;
  /** Actual programmed CC setting for this candidate (next valid step ≥ need). */
  setMa?: number;
  /** LED rated current ceiling used for the setpoint check, when known. */
  ratedCurrent_mA?: number | null;
  /** Setpoint increase over the exact need, in percent of need. */
  setpointOvershootPercent?: number | null;
  /** Warning when the LED voltage is within 10% of the driver's minimum output voltage. */
  voltageEdgeWarning?: string | null;
  /** Voltage headroom above the driver minimum, in percent of the LED voltage. */
  voltageMarginPercent?: number | null;
  isUnverified?: boolean;
  unverifiedReasons?: string[];
  softFlags?: string[];
  splitCount?: number;
  rankScore?: number;
}

export interface SplitDriverRecommendation {
  splitCount: number; // N = 2..N
  averageCurrentPerDriver_mA: number;
  averagePowerPerDriver_W: number;
  maxCurrentPerDriver_mA: number;
  maxPowerPerDriver_W: number;
  matchingDrivers: DriverMatchCandidate[];
  bestMatch: DriverMatchCandidate | null;
}

export interface RejectedDriverDiagnostic {
  driver: DriverMasterItem;
  reasons: string[];
  failedCount?: number;
  summaryLine?: string;
  ruleChecks?: DriverRuleEvaluation[];
}

export interface DriverExplainRule {
  ruleName: string;
  passed: boolean;
  detail: string;
  numbers: string;
}

export interface DriverExplainDiagnostic {
  partNumber: string;
  driverName: string;
  overallPassed: boolean;
  overallReason: string;
  rules: DriverExplainRule[];
}

export interface DriverFilterDiagnostics {
  totalDrivers: number;
  matchedFilters: number;
  matchedVoltage: number;
  disqualifiedByCurrent: number;
  disqualifiedByPowerLoad: number;
  availableCvVoltages?: number[];
  closestRejectedDrivers?: RejectedDriverDiagnostic[];
}

export interface DriverFinderResult {
  calculation: DriverCurrentCalculation;
  calculationTrace?: CalculationTrace;
  feasibleDrivers: DriverMatchCandidate[];
  bestMatch: DriverMatchCandidate | null;
  topAlternatives: DriverMatchCandidate[];
  sameFamilyPassingDrivers?: DriverMatchCandidate[];
  splitFallback: SplitDriverRecommendation | null;
  diagnostics: DriverFilterDiagnostics;
  electricalBestIgnoringSize: DriverMatchCandidate | null;
  sizeRejectionReason: string | null;
  unlistedSizeDrivers: DriverMatchCandidate[];
  unverifiedDrivers?: DriverMatchCandidate[];
  effectiveLocation: EffectiveDriverLocation;
  needsRemote: boolean;
  sizeChecked?: boolean;
  sizeNotCheckedReason?: string | null;
  effectiveSpace: number[] | null;
  effectiveSpaceType: '2d' | '3d' | null;
  activeClearanceMm: number;
  activeEndAllowanceMm: number;
  fixtureLengthMm: number;
  explainDiagnostic?: DriverExplainDiagnostic | null;
  familyCombos?: DriverCombo[];
  comboBaselineRatedW?: number | null;
  dataWarnings?: DriverDataWarning[];
  relaxationSuggestions?: SingleFilterRelaxation[];
  catalogValidation?: DriverCatalogValidation;
}

// Stage 4: Multi-Fixture Drawing Manifest Item
export interface DrawingFixtureItem {
  id: string;
  /** Links this drawing row to the confirmed dispatch entry that created it. */
  sessionLogId?: string;
  /** Which workspace produced this row. Driver-selection rows are draft manifests. */
  source?: 'led' | 'driver';
  ledSpec?: LedSpecSnapshot;
  tag: string;
  requestedLengthMm: number;
  quantity: number;
  ledLengthMm: number;
  fixtureLengthMm: number;
  cct?: string;
  cri?: string;
  selectedOptionTitle?: string;
  // v4 BOM
  bom?: SubpartBOMItem[];
  arrangementMode?: ArrangementMode;
  topology?: Topology;
  overrunMm?: number;
  // Selected driver for this row
  selectedDriverPartNumber?: string;
  selectedDriver?: DriverMasterItem;
  loadPercent?: number;
  splitCount?: number;
  totalCurrent_mA?: number;
  totalPower_W?: number;
  voltageV?: number;
  driverCombo?: SelectedComboSnapshot;
  timestamp?: string;
  driverCurrents?: { needMa: number; setMa: number }[];
  driverStockAllocations?: {
    partNumber: string;
    driverName: string;
    qtyNeeded: number;
    deductedQty: number;
    stockBefore: number | null;
    stockAfter: number | null;
    /** Ledger dispatch created for this deduction, so removing the row can undo it. */
    dispatchId?: string;
  }[];
}

// ─── Team Stock Ledger (reservations + shared on-hand stock) ─────────

export interface StockReservation {
  id: string;
  partNumber: string;
  qty: number;
  /** Person the stock is held for (free text, e.g. "Rahul — Project A"). */
  owner: string;
  note?: string;
  createdAt: number;
  expiresAt: number | null;
  deviceId: string;
  userName: string;
}

export interface StockDispatchRecord {
  id: string;
  partNumber: string;
  qty: number;
  tag?: string;
  owner?: string;
  createdAt: number;
  deviceId: string;
}

export interface TeamStockLedger {
  revision: number;
  updatedAt: number;
  updatedBy: string;
  /** Absolute on-hand stock per driver part number. */
  onHand: Record<string, number>;
  reservations: StockReservation[];
  dispatches: StockDispatchRecord[];
  /** Op ids already folded into this ledger (idempotency guard). */
  appliedOps: string[];
}

export type StockOp =
  | { id: string; at: number; type: 'seed'; onHand: Record<string, number>; deviceId: string }
  | { id: string; at: number; type: 'setOnHand'; items: Record<string, number>; deviceId: string }
  | { id: string; at: number; type: 'reserve'; reservation: StockReservation; deviceId: string }
  | { id: string; at: number; type: 'release'; reservationId: string; deviceId: string }
  | {
      id: string;
      at: number;
      type: 'consume';
      partNumber: string;
      qty: number;
      reservationId?: string;
      dispatch: StockDispatchRecord;
      deviceId: string;
    }
  | { id: string; at: number; type: 'restore'; partNumber: string; qty: number; dispatchId?: string; deviceId: string };

export interface TeamStockConfig {
  enabled: boolean;
  /** Optional shared JSON file (OneDrive / network share). Empty = this PC's local ledger. */
  ledgerPath: string;
  /** Optional remote app origin that hosts the ledger API, e.g. http://192.168.1.20:8080 */
  hubUrl: string;
  userName: string;
  deviceId: string;
  /** Default reservation lifetime in hours. */
  defaultReserveHours: number;
}

export interface TeamStockSnapshot {
  onHand: Record<string, number>;
  reservations: StockReservation[];
  dispatches: StockDispatchRecord[];
  revision: number;
  updatedAt: number;
}
