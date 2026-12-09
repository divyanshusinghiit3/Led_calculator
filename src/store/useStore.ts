import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type {
  StockInventory,
  ModuleSize,
  OptimizationMode,
  CalculationResult,
  FixtureOption,
  SessionLogEntry,
  LedProfile,
  NamedLedProfile,
  DriverFinderResult,
  DrawingFixtureItem,
  LedItem,
  ProfileItem,
  DriverLocationMode,
  RatingUnit,
  LedSpec,
  LedSpecGroup,
  LedFamily,
  InventoryOverride,
  InventoryOverridesMap,
  ArrangementResult,
  DriverMasterItem,
  DriverCurrentCalculation,
  DriverCombo,
  SelectedComboSnapshot,
  LedSpecSnapshot,
  StockOp,
  TeamStockConfig,
  TeamStockLedger,
  TeamStockSnapshot,
} from '../types';
import { DEFAULT_MODULE_SIZES, MAX_EXTRUSION_LENGTH_MM, LOAD_CC_MAX, LOAD_CV_MAX, isDaliDimming, DALI_FLICKER_PREFERENCE } from '../types';
import { calculateFixtureOptions } from '../algorithm/fixtureCalculator';
import {
  V4_SPECS,
  V4_SPEC_GROUPS,
  V4_FAMILIES,
  ALL_LEDS,
  ALL_PROFILES,
  ALL_DRIVERS,
  DEFAULT_LED_PROFILE,
  VALID_CV_VOLTAGES,
  CLEARANCE_MM,
  matchDrivers,
  loadSavedProfiles,
  saveNamedProfile,
  deleteNamedProfile,
} from '../algorithm/driverCalculator';
import { calculateArrangement, cobOperatingCurrentMa } from '../algorithm/arrangementEngine';
import type { DriverStockMetadata } from '../utils/driverStockImport';
import {
  applyStockOps,
  buildDriverStockIndex,
  enqueueStockOps,
  flushPendingOps,
  loadCachedLedger,
  loadPendingOps,
  loadTeamStockConfig,
  makeConsumeOp,
  makeReleaseOp,
  makeReserveOp,
  makeRestoreOp,
  makeSeedOp,
  makeSetOnHandOp,
  pullLedger,
  reservationsForPart,
  saveCachedLedger,
  saveTeamStockConfig,
  snapshotFromLedger,
  withStockAvailability,
} from '../services/teamStock';

const OVERRIDES_STORAGE_KEY = 'lightforms_inventory_overrides_v4';

export type DriverStockOverrides = Record<string, number>;
export type DriverStockMetadataMap = Record<string, DriverStockMetadata>;

export interface DriverStockRefreshSummary {
  matched: number;
  changed: number;
  unchanged: number;
  unknown: string[];
}

function applyDriverStockOverrides(
  drivers: DriverMasterItem[],
  overrides: DriverStockOverrides,
  metadataMap: DriverStockMetadataMap = {}
): DriverMasterItem[] {
  const hasOverrides = Object.keys(overrides).length > 0;
  const hasMetadata = Object.keys(metadataMap).length > 0;
  if (!hasOverrides && !hasMetadata) return drivers;
  return drivers.map((driver) => {
    const hasStock = Object.prototype.hasOwnProperty.call(overrides, driver.partNumber);
    const meta = metadataMap[driver.partNumber];
    if (!hasStock && !meta) return driver;
    return {
      ...driver,
      ...(hasStock ? { stock: overrides[driver.partNumber] } : {}),
      ...(meta?.driverName && !driver.driverName ? { driverName: meta.driverName } : {}),
      ...(meta?.minStockLevel !== undefined ? { minStockLevel: meta.minStockLevel } : {}),
      ...(meta?.stockLocation !== undefined ? { stockLocation: meta.stockLocation } : {}),
      ...(meta?.stockUnit !== undefined ? { stockUnit: meta.stockUnit } : {}),
      ...(meta?.stockUpdatedOn !== undefined ? { stockUpdatedOn: meta.stockUpdatedOn } : {}),
      ...(meta?.stockNotes !== undefined ? { stockNotes: meta.stockNotes } : {}),
    };
  });
}

/**
 * The team-stock poll runs every 15 seconds. It should only disturb the driver
 * workspace when the quantities that matching actually uses have changed.
 */
function sameStockAvailability(
  current: DriverMasterItem[],
  next: DriverMasterItem[]
): boolean {
  if (current === next) return true;
  if (current.length !== next.length) return false;
  const byPart = new Map(current.map((driver) => [driver.partNumber, driver]));
  for (const driver of next) {
    const previous = byPart.get(driver.partNumber);
    if (!previous) return false;
    if (previous.stock !== driver.stock) return false;
    if (previous.availableStock !== driver.availableStock) return false;
    if (previous.reservedQty !== driver.reservedQty) return false;
    if (previous.ownReservedQty !== driver.ownReservedQty) return false;
  }
  return true;
}

function sanitizeDriverStockMetadata(value: unknown): DriverStockMetadataMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: DriverStockMetadataMap = {};
  for (const [partNumber, meta] of Object.entries(value)) {
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) continue;
    result[partNumber] = meta as DriverStockMetadata;
  }
  return result;
}

function sanitizeDriverStockOverrides(value: unknown): DriverStockOverrides {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, number] =>
      typeof entry[1] === 'number' && Number.isFinite(entry[1])
    )
  );
}

function loadInventoryOverrides(): InventoryOverridesMap {
  try {
    const raw = localStorage.getItem(OVERRIDES_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    console.warn('Failed to load inventory overrides from localStorage:', e);
    return {};
  }
}

function saveInventoryOverrides(overrides: InventoryOverridesMap): void {
  try {
    localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(overrides));
  } catch (e) {
    console.warn('Failed to save inventory overrides to localStorage:', e);
  }
}

/** Resolve the modular family that a spec part number belongs to. */
export function familyForSpec(families: LedFamily[], specPartNumber: string | null | undefined): LedFamily | null {
  if (!specPartNumber) return null;
  return (
    families.find((f) =>
      f.subparts.some(
        (sp) =>
          sp.specId === specPartNumber ||
          sp.partNumber === specPartNumber ||
          specPartNumber.startsWith(sp.specId) ||
          sp.partNumber.split('/').includes(specPartNumber)
      )
    ) || null
  );
}

function findCatalogSpec(specs: LedSpec[], partNumber: string | null | undefined): LedSpec | null {
  if (!partNumber) return null;
  return specs.find((spec) => spec.partNumber === partNumber)
    || specs.find((spec) => spec.cctVariants.some((variant) => variant.partNumber === partNumber))
    || specs.find((spec) => spec.partNumber.startsWith(`${partNumber}-`))
    || null;
}

/**
 * Capture the compact LED identity that belongs with a dispatch or drawing row.
 * Catalog specs carry the normalized full name; custom profiles carry the typed name.
 */
function buildLedSpecSnapshot(specs: LedSpec[], profile: LedProfile): LedSpecSnapshot | undefined {
  const spec = findCatalogSpec(specs, profile.selectedSpecId)
    || findCatalogSpec(specs, profile.selectedLedId);
  if (spec) {
    const isFixedPiece = spec.arrangementMode === 'FIXED' && spec.topology === 'single';
    const ratedPower = isFixedPiece
      ? spec.power.wPiece ?? spec.power.ratedPower
      : spec.power.wPerM ?? spec.power.ratedPower;
    const operatingCurrent_mA = spec.source === 'COB' && spec.power.wPiece
      ? Number(cobOperatingCurrentMa(spec.power.wPiece, spec.voltage.vLo || spec.voltage.vHi || 0).toFixed(2))
      : spec.operatingCurrent_mA ?? null;
    return {
      partNumber: spec.partNumber,
      name: spec.name,
      voltageV: Math.max(spec.voltage.vLo || 0, spec.voltage.vHi || 0) || profile.voltageV || null,
      driveType: spec.driveType,
      operatingCurrent_mA,
      ratedPower: ratedPower ?? null,
      powerUnit: isFixedPiece ? 'W/pc' : 'W/m',
    };
  }

  if (!profile.name) return undefined;
  return {
    partNumber: profile.selectedLedId || 'CUSTOM',
    name: profile.name,
    voltageV: Number.isFinite(profile.voltageV) && profile.voltageV > 0 ? profile.voltageV : null,
    driveType: profile.driveType,
    operatingCurrent_mA: null,
    ratedPower: Number.isFinite(profile.ratingValue) && profile.ratingValue > 0 ? profile.ratingValue : null,
    powerUnit: profile.ratingUnit === 'W/m' ? 'W/m' : null,
  };
}

/**
 * Clearance is measured against the chosen cavity. A stored value that is at
 * least as large as the cavity cannot describe a real gap (it is usually left
 * over from a different profile) and would hide every driver, including the
 * combination layouts. Reset only that impossible case so explicit, workable
 * clearances are preserved.
 */
function sanitizeProfileClearance(profile: LedProfile): LedProfile {
  const clearance = Math.max(0, profile.clearanceMm ?? CLEARANCE_MM);
  if (clearance <= 0) return profile;
  const rawW = profile.selectedProfile?.space?.[0] ?? profile.selectedProfile?.bodySpace?.[0] ?? null;
  const rawH = profile.selectedProfile?.space?.[1] ?? profile.selectedProfile?.bodySpace?.[1] ?? null;
  const impossibleW = rawW !== null && clearance >= rawW;
  const impossibleH = rawH !== null && clearance >= rawH;
  if (impossibleW || impossibleH) {
    return { ...profile, clearanceMm: CLEARANCE_MM };
  }
  return profile;
}

function clampCatalogVoltage(profile: LedProfile, specs: LedSpec[]): LedProfile {
  if (profile.ledTypeMode !== 'catalog' || !Number.isFinite(profile.voltageV)) return profile;
  const spec = findCatalogSpec(specs, profile.selectedSpecId)
    || findCatalogSpec(specs, profile.selectedLedId);
  if (!spec) return profile;
  const maxVoltageV = Math.max(spec.voltage.vLo || 0, spec.voltage.vHi || 0);
  if (maxVoltageV <= 0 || profile.voltageV <= maxVoltageV) return profile;
  return {
    ...profile,
    voltageV: maxVoltageV,
    voltageVHi: profile.driveType === 'CV' ? maxVoltageV : spec.voltage.vHi || maxVoltageV,
    voltageOverrideV: maxVoltageV,
    powerDensityWm: profile.ratingUnit === 'W/m'
      ? profile.ratingValue
      : Number(((maxVoltageV * profile.ratingValue) / 1000).toFixed(2)),
  };
}

export const createDefaultStock = (sizes: ModuleSize[] = DEFAULT_MODULE_SIZES): StockInventory => {
  const stock: StockInventory = {};
  sizes.forEach((size) => {
    stock[size] = size <= 100 ? 20 : 10;
  });
  return stock;
};

/**
 * One spec evaluated with the current profile inputs (voltage, typed power,
 * drive type). Used for the active spec and for the multi-select comparison.
 */
function prepareSpecMatch(
  profile: LedProfile,
  spec: LedSpec,
  family: LedFamily | null,
  override: InventoryOverride | null,
  ledLengthMm: number,
  fixtureLengthMm: number,
  quantity: number,
  availableLeds: LedSpec[],
  driversList: DriverMasterItem[]
) {
  const boundedProfile = clampCatalogVoltage(profile, availableLeds);
  const catalogDriveType = profile.ledTypeMode === 'catalog' ? spec.driveType : profile.driveType;
  const arrangement = calculateArrangement({
    spec,
    family,
    targetLengthMm: ledLengthMm,
    electricalLengthMm: ledLengthMm,
    // CV voltage stays fixed by the LED profile and is datasheet-driven; CC
    // honours a typed drive level.
    driveLevelW: boundedProfile.driveType === 'CV' ? null : (boundedProfile.maxAllowedPower_W ?? null),
    maxAllowedPower_W: null,
    voltageOverrideV: boundedProfile.voltageOverrideV ?? (boundedProfile.ledTypeMode === 'custom' ? boundedProfile.voltageV : null),
    driveTypeOverride: catalogDriveType,
    override,
    roundDownOverrun: profile.roundDownOverrun ?? false,
    selectedCct: profile.selectedCct || 'Std',
    availableLeds,
  });

  const effectiveDriveType = catalogDriveType;
  const profileForSpec: LedProfile = {
    ...boundedProfile,
    driveType: effectiveDriveType,
    voltageV: arrangement.voltageV,
    voltageVHi: arrangement.voltageVHi ?? arrangement.voltageV,
    // Drive level sizes the LED; it is not a ceiling on the driver's rated power.
    maxAllowedPower_W: null,
    ratingValue: arrangement.driveLevel_W,
    powerDensityWm: arrangement.driveLevel_W,
  };

  const defaultLoadCap = effectiveDriveType === 'CC' ? LOAD_CC_MAX : LOAD_CV_MAX;
  const maxLoadingPercent = typeof profile.maxLoadingPercent === 'number' && Number.isFinite(profile.maxLoadingPercent)
    ? Math.max(1, Math.min(defaultLoadCap, profile.maxLoadingPercent))
    : defaultLoadCap;
  profileForSpec.maxLoadingPercent = maxLoadingPercent;

  // FIXED single-piece LEDs (e.g. COB) normalise to 1 m in the arrangement;
  // use that as the electrical reference so the mA/m × length display is 1 m.
  // Every other mode sizes drivers from the exact requested LED length while
  // the BOM keeps its physical overrun (see arrangementEngine).
  const effLengthMm =
    arrangement.arrangementMode === 'FIXED' && arrangement.achievedLengthMm > 0
      ? arrangement.achievedLengthMm
      : ledLengthMm;
  const electricalLengthM = effLengthMm / 1000;
  const exactCurrent_mA =
    arrangement.topology === 'single' && arrangement.calculationTrace?.cobCurrent
      ? arrangement.current_mA
      : arrangement.voltageV > 0
        ? (arrangement.power_W / arrangement.voltageV) * 1000
        : arrangement.current_mA;
  const calcOverride: DriverCurrentCalculation = {
    lengthMm: effLengthMm,
    lengthM: Number(electricalLengthM.toFixed(3)),
    lengthBasis: boundedProfile.lengthBasis,
    voltageV: arrangement.voltageV,
    ratingUnit: 'W/m',
    ratingValue: arrangement.driveLevel_W,
    powerDensityWm: arrangement.driveLevel_W,
    currentPerM: arrangement.topology === 'series-add' || arrangement.topology === 'single'
      ? exactCurrent_mA / Math.max(0.001, electricalLengthM)
      : ((arrangement.calculationTrace?.driveLevelValue ?? arrangement.driveLevel_W) / arrangement.voltageV) * 1000,
    totalCurrent_mA: arrangement.current_mA,
    exactCurrent_mA,
    totalPower_W: arrangement.power_W,
    calculatedPower_W: arrangement.power_W,
    designPower_W: boundedProfile.powerCapW && boundedProfile.powerCapW > 0
      ? Math.min(arrangement.power_W, boundedProfile.powerCapW)
      : arrangement.power_W,
    ratedPower_W: arrangement.calculationTrace?.pRatedTotal_W ?? arrangement.power_W,
    powerCapW: boundedProfile.powerCapW ?? null,
    minDriverRating_W: arrangement.power_W / (maxLoadingPercent / 100),
    maxLoadingPercent,
  };

  const args: Parameters<typeof matchDrivers> = [
    profileForSpec,
    ledLengthMm,
    fixtureLengthMm,
    driversList,
    Math.max(1, quantity),
    true,
    calcOverride,
    arrangement,
  ];

  return { arrangement, args };
}

function comboSnapshot(combo: DriverCombo): SelectedComboSnapshot {
  const sectionLabel = (unit: DriverCombo['units'][number]): string =>
    /\d\s*mm/i.test(unit.sectionLabel)
      ? unit.sectionLabel
      : `${unit.sectionLabel} (${unit.sectionMm}mm)`;
  return {
    id: combo.id,
    familyLabel: combo.familyLabel,
    controlType: combo.controlType,
    driverCount: combo.driverCount,
    ratedPowerTotal_W: combo.ratedPowerTotal_W,
    worstLoadPercent: combo.worstLoadPercent,
    members: combo.members.map((m) => {
      const units = combo.units.filter((u) => u.partNumber === m.driver.partNumber);
      return {
        partNumber: m.driver.partNumber,
        count: m.count,
        setMa: units.length > 0 ? Math.max(...units.map((u) => u.setMa)) : 0,
        sectionLabel: units.map(sectionLabel).join(', '),
      };
    }),
    units: combo.units.map((unit) => ({
      partNumber: unit.partNumber,
      sectionLabel: sectionLabel(unit),
      lengthMm: unit.sectionMm,
      needMa: unit.needMa,
      setMa: unit.setMa,
      loadPercent: unit.loadPercent,
    })),
  };
}

function comboLabel(combo: DriverCombo): string {
  return combo.members
    .map((m) => `${m.count}× ${m.driver.partNumber}`)
    .join(' + ');
}

/** Advance a purely numeric drawing tag (1 -> 2, 1001 -> 1002) and leave free-form tags unchanged. */
function nextDrawingTag(current: string): string {
  if (!/^\d+$/.test(current)) return current;
  const next = parseInt(current, 10) + 1;
  return String(next).padStart(current.length, '0');
}

interface AppStore {
  // Navigation / Screen (1: Module Stock Inventory, 2: Fixture Studio, 3: Dispatches & Results)
  currentScreen: 1 | 2 | 3;
  setScreen: (screen: 1 | 2 | 3) => void;

  // Workspace mode: opening chooser, basic LED calculator, or driver selection
  workspaceMode: 'choose' | 'led' | 'driver';
  setWorkspaceMode: (mode: 'choose' | 'led' | 'driver') => void;

  // v4: Inventory Setup & Master Catalog
  inventorySpecs: LedSpec[];
  inventorySpecGroups: LedSpecGroup[];
  inventoryFamilies: LedFamily[];
  inventoryProfiles: ProfileItem[];
  inventoryDrivers: DriverMasterItem[];
  driverStockOverrides: DriverStockOverrides;
  driverStockMetadata: DriverStockMetadataMap;
  driverStockUpdatedAt: number | null;
  driverStockFileName: string | null;
  refreshDriverStock: (
    stockByPart: Record<string, number>,
    sourceName?: string,
    metadataByPart?: DriverStockMetadataMap
  ) => DriverStockRefreshSummary;
  inventoryOverrides: InventoryOverridesMap;
  setInventoryOverride: (partNumber: string, override: Partial<InventoryOverride>) => void;
  resetInventoryOverrides: () => void;
  importInventoryOverrides: (overrides: InventoryOverridesMap) => void;
  exportInventoryOverrides: () => void;
  activeArrangement: ArrangementResult | null;
  selectFamily: (familyId: string | null) => void;
  selectSpecGroup: (specId: string | null) => void;

  // Screen 1: Inventory & Dynamic Module Sizes
  moduleSizes: ModuleSize[];
  setModuleSizes: (sizes: ModuleSize[]) => void;
  addModuleSize: (size: number, initialCount?: number) => void;
  removeModuleSize: (size: number) => void;
  stock: StockInventory;
  updateStockCount: (size: ModuleSize, count: number) => void;
  resetStock: () => void;

  // Screen 2: Calculation Inputs
  drawingNo: string;
  setDrawingNo: (drawingNo: string) => void;
  cct: string;
  setCct: (cct: string) => void;
  cri: string;
  setCri: (cri: string) => void;
  requestedLengthMm: number;
  setRequestedLengthMm: (length: number) => void;
  /** LED length and drawing tag used by the standalone Driver Selection workspace. */
  driverLengthMm: number;
  setDriverLengthMm: (length: number) => void;
  driverDrawingNo: string;
  setDriverDrawingNo: (drawingNo: string) => void;
  quantityRequested: number;
  setQuantityRequested: (qty: number) => void;
  optimizationMode: OptimizationMode;
  setOptimizationMode: (mode: OptimizationMode) => void;
  gapToleranceMm: number;
  setGapToleranceMm: (mm: number) => void;
  endGapMm: number;
  setEndGapMm: (mm: number) => void;

  // Calculation Results
  calculationResult: CalculationResult | null;
  selectedOptionId: string | null;
  setSelectedOptionId: (id: string | null) => void;

  // v2 & v3: LED Profile & Driver Finder
  ledProfile: LedProfile;
  updateLedProfile: (partial: Partial<LedProfile>) => void;
  selectLedItem: (led: LedItem) => void;
  selectProfileItem: (profile: ProfileItem) => void;
  setDriverLocationMode: (mode: DriverLocationMode) => void;
  savedProfiles: NamedLedProfile[];
  saveCurrentProfile: (customName?: string) => void;
  loadProfile: (profile: LedProfile) => void;
  deleteProfile: (id: string) => void;

  driverResult: DriverFinderResult | null;
  driverCalculationStatus: 'idle' | 'calculating' | 'error';
  selectedDriverPartNumber: string | null;
  setSelectedDriverPartNumber: (partNumber: string | null) => void;
  selectedComboId: string | null;
  setSelectedComboId: (id: string | null) => void;
  runDriverCalculation: () => void;

  // Team stock: shared on-hand stock + reservations across devices
  teamStockConfig: TeamStockConfig;
  teamStockLedger: TeamStockLedger;
  teamStockSnapshot: TeamStockSnapshot;
  teamStockStatus: 'off' | 'idle' | 'syncing' | 'error';
  teamStockError: string | null;
  teamStockLastSyncAt: number | null;
  teamStockPendingCount: number;
  configureTeamStock: (patch: Partial<TeamStockConfig>) => void;
  syncTeamStock: (options?: { seedIfEmpty?: boolean }) => Promise<void>;
  reserveDriverStock: (partNumber: string, qty: number, owner: string, note?: string, hours?: number) => void;
  releaseDriverReservation: (reservationId: string) => void;
  publishCurrentStock: () => void;
  getDriverAvailability: (partNumber: string) => {
    onHand: number;
    reservedByOthers: number;
    ownReserved: number;
    available: number;
    free: number;
  };

  // Stage 2: Drawing Fixtures Table
  drawingFixtures: DrawingFixtureItem[];
  addCurrentToDrawingTable: () => void;
  updateDrawingFixtureDriver: (id: string, driverPartNumber: string) => void;
  updateDrawingFixtureQuantity: (id: string, quantity: number) => void;
  removeDrawingFixture: (id: string) => void;
  clearDrawingFixtures: () => void;

  // Actions
  runCalculation: () => void;
  confirmAndDeduct: (optionToDeduct?: FixtureOption, quantityToDeduct?: number) => void;

  // Session Log & History
  sessionLog: SessionLogEntry[];
  undoLogEntry: (id: string) => void;
  clearSessionLog: () => void;
  resetAll: () => void;
}

let pendingMatch: ReturnType<typeof setTimeout> | undefined;
let matchWorker: Worker | null = null;

function cancelDriverMatch() {
  clearTimeout(pendingMatch);
  matchWorker?.terminate();
  matchWorker = null;
}

export const useStore = create<AppStore>()(
  persist(
    (set, get) => ({
  currentScreen: 2,
  setScreen: (screen) => set({ currentScreen: screen }),

  workspaceMode: 'choose',
  setWorkspaceMode: (mode) => {
    set({
      workspaceMode: mode,
      selectedComboId: null,
      selectedDriverPartNumber: null,
      // Both workspaces start on their calculator/selection screen, not on Results.
      currentScreen: mode === 'choose' ? get().currentScreen : 2,
    });
    if (mode === 'driver') {
      get().runDriverCalculation();
    } else {
      cancelDriverMatch();
      set({ driverResult: null, activeArrangement: null, driverCalculationStatus: 'idle' });
    }
  },

  // v4 Inventory & Arrangement State
  inventorySpecs: V4_SPECS,
  inventorySpecGroups: V4_SPEC_GROUPS,
  inventoryFamilies: V4_FAMILIES,
  inventoryProfiles: ALL_PROFILES,
  inventoryDrivers: ALL_DRIVERS,
  driverStockOverrides: {},
  driverStockMetadata: {},
  driverStockUpdatedAt: null,
  driverStockFileName: null,
  refreshDriverStock: (stockByPart, sourceName, metadataByPart) => {
    const state = get();
    const knownParts = new Set(state.inventoryDrivers.map((driver) => driver.partNumber));
    const updates: DriverStockOverrides = {};
    const unknown: string[] = [];

    for (const [partNumber, value] of Object.entries(stockByPart)) {
      if (!knownParts.has(partNumber) || !Number.isFinite(value)) {
        unknown.push(partNumber);
        continue;
      }
      updates[partNumber] = Math.max(0, Math.trunc(value));
    }

    let changed = 0;
    const nextOverrides = { ...state.driverStockOverrides };
    const nextMetadata = { ...state.driverStockMetadata };
    if (metadataByPart) {
      for (const [partNumber, meta] of Object.entries(metadataByPart)) {
        if (!knownParts.has(partNumber) || !meta) continue;
        nextMetadata[partNumber] = { ...nextMetadata[partNumber], ...meta };
      }
    }

    const inventoryDrivers = state.inventoryDrivers.map((driver) => {
      const hasStockUpdate = Object.prototype.hasOwnProperty.call(updates, driver.partNumber);
      const meta = metadataByPart?.[driver.partNumber];
      if (!hasStockUpdate && !meta) return driver;

      const stock = hasStockUpdate ? updates[driver.partNumber] : driver.stock;
      if (hasStockUpdate && stock !== null) {
        nextOverrides[driver.partNumber] = stock;
      }
      if (hasStockUpdate && driver.stock !== stock) {
        changed++;
      }
      return {
        ...driver,
        stock,
        ...(meta?.driverName && !driver.driverName ? { driverName: meta.driverName } : {}),
        ...(meta?.minStockLevel !== undefined ? { minStockLevel: meta.minStockLevel } : {}),
        ...(meta?.stockLocation !== undefined ? { stockLocation: meta.stockLocation } : {}),
        ...(meta?.stockUnit !== undefined ? { stockUnit: meta.stockUnit } : {}),
        ...(meta?.stockUpdatedOn !== undefined ? { stockUpdatedOn: meta.stockUpdatedOn } : {}),
        ...(meta?.stockNotes !== undefined ? { stockNotes: meta.stockNotes } : {}),
      };
    });
    const matched = Object.keys(updates).length;
    const stockOps: StockOp[] = matched > 0
      ? [makeSetOnHandOp(state.teamStockConfig, updates)]
      : [];
    const nextLedger = applyStockOps(state.teamStockLedger, stockOps);
    if (stockOps.length > 0) {
      saveCachedLedger(nextLedger);
      enqueueStockOps(stockOps);
    }

    set({
      inventoryDrivers,
      driverStockOverrides: nextOverrides,
      driverStockMetadata: nextMetadata,
      driverStockUpdatedAt: Date.now(),
      driverStockFileName: sourceName?.trim() || null,
      teamStockLedger: nextLedger,
      teamStockSnapshot: snapshotFromLedger(nextLedger),
      teamStockPendingCount: loadPendingOps().length,
    });
    get().runDriverCalculation();
    if (state.teamStockConfig.enabled && stockOps.length > 0) {
      void get().syncTeamStock();
    }

    return {
      matched,
      changed,
      unchanged: matched - changed,
      unknown,
    };
  },
  inventoryOverrides: loadInventoryOverrides(),
  activeArrangement: null,

  setInventoryOverride: (partNumber, override) => {
    const prev = get().inventoryOverrides;
    const current = prev[partNumber] || {};
    const updated = {
      ...prev,
      [partNumber]: { ...current, ...override },
    };
    saveInventoryOverrides(updated);
    set({ inventoryOverrides: updated });
    get().runDriverCalculation();
  },

  resetInventoryOverrides: () => {
    saveInventoryOverrides({});
    set({ inventoryOverrides: {} });
    get().runDriverCalculation();
  },

  importInventoryOverrides: (overrides) => {
    if (!overrides || typeof overrides !== 'object') return;
    const merged = { ...get().inventoryOverrides, ...overrides };
    saveInventoryOverrides(merged);
    set({ inventoryOverrides: merged });
    get().runDriverCalculation();
  },

  exportInventoryOverrides: () => {
    const { inventoryOverrides } = get();
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(inventoryOverrides, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', 'inventory_overrides.json');
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  },

  selectFamily: (familyId) => {
    const { inventoryFamilies, inventorySpecs } = get();
    const family = familyId ? inventoryFamilies.find((f) => f.familyId === familyId) || null : null;
    const primaryId = family && family.subparts.length > 0 ? family.subparts[0].specId : null;
    const spec = primaryId
      ? inventorySpecs.find(
          (s) => s.partNumber === primaryId || s.partNumber.startsWith(primaryId)
        ) || null
      : null;

    set((state) => {
      if (!spec) {
        return {
          ledProfile: { ...state.ledProfile, selectedFamilyId: familyId },
          selectedDriverPartNumber: null,
          selectedComboId: null,
        };
      }
      const pieceLenMm = spec.dimensions.lengthMm && spec.dimensions.lengthMm > 0
        ? spec.dimensions.lengthMm
        : null;
      const ratedWPerM =
        spec.power.powerBasis === 'per_m'
          ? spec.power.wPerM || 20
          : spec.power.wPerM && spec.power.wPerM > 0
          ? spec.power.wPerM
          : spec.power.wPiece && pieceLenMm
          ? (spec.power.wPiece * 1000) / pieceLenMm
          : 20;
      const cct = spec.cctVariants && spec.cctVariants.length > 0 ? spec.cctVariants[0].cct : 'Std';

      return {
        ledProfile: {
          ...state.ledProfile,
          ledTypeMode: 'catalog',
          selectedSource: spec.source,
          selectedFamilyId: familyId,
          selectedCatalogGroupId: null,
          selectedSpecId: spec.partNumber,
          selectedLedId: spec.partNumber,
          selectedCct: cct,
          voltageV: spec.voltage.vLo || 36,
          voltageVHi: spec.voltage.vHi || spec.voltage.vLo || 36,
          voltageOverrideV: null,
          driveType: spec.driveType,
          ratingUnit: 'W/m',
          ratingValue: ratedWPerM,
          powerDensityWm: ratedWPerM,
          driveLevel: ratedWPerM,
          maxAllowedPower_W: null,
        },
        selectedDriverPartNumber: null,
        selectedComboId: null,
      };
    });
    get().runDriverCalculation();
  },

  selectSpecGroup: (specId) => {
    set((state) => {
      const spec = state.inventorySpecs.find((s) => s.partNumber === specId);
      if (!spec) return state;

      const pieceLenMm = spec.dimensions.lengthMm && spec.dimensions.lengthMm > 0 ? spec.dimensions.lengthMm : null;
      const ratedWPerM =
        spec.power.powerBasis === 'per_m'
          ? spec.power.wPerM || 20
          : spec.power.wPerM && spec.power.wPerM > 0
          ? spec.power.wPerM
          : spec.power.wPiece && pieceLenMm
          ? (spec.power.wPiece * 1000) / pieceLenMm
          : 20;
      const cct = spec.cctVariants && spec.cctVariants.length > 0 ? spec.cctVariants[0].cct : 'Std';
      const family = familyForSpec(state.inventoryFamilies, spec.partNumber);
      const group = state.inventorySpecGroups.find(
        (item) => item.primaryPartNumber === spec.partNumber || item.memberPartNumbers.includes(spec.partNumber)
      );

      return {
        ledProfile: {
          ...state.ledProfile,
          ledTypeMode: 'catalog',
          selectedSource: spec.source,
          selectedFamilyId: family ? family.familyId : null,
          selectedCatalogGroupId: group?.specId ?? null,
          selectedSpecId: specId,
          selectedLedId: spec.partNumber,
          selectedCct: cct,
          voltageV: spec.voltage.vLo || 36,
          voltageVHi: spec.voltage.vHi || spec.voltage.vLo || 36,
          voltageOverrideV: null,
          driveType: spec.driveType,
          ratingUnit: 'W/m',
          ratingValue: ratedWPerM,
          powerDensityWm: ratedWPerM,
          driveLevel: ratedWPerM,
          maxAllowedPower_W: null,
        },
        selectedDriverPartNumber: null,
        selectedComboId: null,
      };
    });
    get().runDriverCalculation();
  },

  moduleSizes: [...DEFAULT_MODULE_SIZES],

  setModuleSizes: (sizes) => {
    const validSizes = Array.from(new Set(sizes.filter((s) => s > 0))).sort((a, b) => b - a);
    if (validSizes.length === 0) return;

    const newStock: StockInventory = {};
    const oldStock = get().stock;
    validSizes.forEach((sz) => {
      newStock[sz] = oldStock[sz] !== undefined ? oldStock[sz] : (sz <= 100 ? 20 : 10);
    });

    set({ moduleSizes: validSizes, stock: newStock });
    if (get().requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  addModuleSize: (size, initialCount = 10) => {
    const num = Math.round(size);
    if (num <= 0 || isNaN(num)) return;
    const { moduleSizes, stock } = get();
    if (moduleSizes.includes(num)) return;

    const updatedSizes = [...moduleSizes, num].sort((a, b) => b - a);
    const updatedStock = { ...stock, [num]: Math.max(0, initialCount) };

    set({ moduleSizes: updatedSizes, stock: updatedStock });
    if (get().requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  removeModuleSize: (size) => {
    const { moduleSizes, stock } = get();
    if (moduleSizes.length <= 1) return; // Keep at least one size

    const updatedSizes = moduleSizes.filter((s) => s !== size);
    const updatedStock = { ...stock };
    delete updatedStock[size];

    set({ moduleSizes: updatedSizes, stock: updatedStock });
    if (get().requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  stock: createDefaultStock(),

  updateStockCount: (size, count) => {
    const validCount = Math.max(0, Math.floor(count));
    set((state) => ({
      stock: { ...state.stock, [size]: validCount },
    }));
    const { currentScreen, requestedLengthMm } = get();
    if ((currentScreen === 2 || currentScreen === 3) && requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  resetStock: () => {
    const { moduleSizes } = get();
    set({ stock: createDefaultStock(moduleSizes) });
    if (get().requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  drawingNo: '1001',
  setDrawingNo: (drawingNo) => set({ drawingNo }),

  cct: '3000K',
  setCct: (cct) => set({ cct }),

  cri: '90',
  setCri: (cri) => set({ cri }),

  requestedLengthMm: 1124,
  setRequestedLengthMm: (length) => {
    const val = Math.max(0, Math.min(MAX_EXTRUSION_LENGTH_MM, length));
    set({ requestedLengthMm: val, selectedDriverPartNumber: null, selectedComboId: null });
    if (val > 0) {
      get().runCalculation();
    } else {
      set({ calculationResult: null, selectedOptionId: null, driverResult: null });
    }
  },

  driverLengthMm: 1120,
  setDriverLengthMm: (length) => {
    const val = Math.max(1, Math.min(MAX_EXTRUSION_LENGTH_MM, Math.round(length) || 1));
    if (val === get().driverLengthMm) return;
    set({ driverLengthMm: val });
    if (get().workspaceMode === 'driver') {
      get().runDriverCalculation();
    }
  },

  driverDrawingNo: '1001',
  setDriverDrawingNo: (driverDrawingNo) => set({ driverDrawingNo }),

  quantityRequested: 1,
  setQuantityRequested: (qty) => {
    const validQty = Math.max(1, Math.min(100, Math.floor(qty) || 1));
    if (validQty === get().quantityRequested) return;
    set({ quantityRequested: validQty });
    if (get().workspaceMode === 'driver') {
      get().runDriverCalculation();
    } else if (get().requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  optimizationMode: 'stock-specific',
  setOptimizationMode: (mode) => {
    set({ optimizationMode: mode, selectedDriverPartNumber: null });
    if (get().requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  gapToleranceMm: 3,
  setGapToleranceMm: (mm) => {
    const valid = Math.max(0, Math.min(20, mm));
    set({ gapToleranceMm: valid, selectedDriverPartNumber: null });
    if (get().requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  endGapMm: 2,
  setEndGapMm: (mm) => {
    const valid = Math.max(0, Math.min(25, Number(mm.toFixed(2))));
    set({ endGapMm: valid, selectedDriverPartNumber: null });
    if (get().requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  calculationResult: null,
  selectedOptionId: null,
  setSelectedOptionId: (id) => {
    set({ selectedOptionId: id, selectedDriverPartNumber: null });
    get().runDriverCalculation();
  },

  // v2 & v3: LED Profile & Driver Finder
  ledProfile: { ...DEFAULT_LED_PROFILE },
  savedProfiles: loadSavedProfiles(),
  updateLedProfile: (partial) => {
    set((state) => {
      let merged = { ...state.ledProfile, ...partial };
      // Switching to CV without an explicit voltage snaps to a common CV rail.
      if (
        partial.driveType === 'CV' &&
        partial.voltageV === undefined &&
        !VALID_CV_VOLTAGES.includes(merged.voltageV)
      ) {
        merged.voltageV = 24;
        merged.voltageVHi = 24;
      } else if (merged.driveType === 'CV' && partial.voltageV !== undefined && partial.voltageVHi === undefined) {
        merged.voltageVHi = merged.voltageV;
      }
      merged = clampCatalogVoltage(merged, state.inventorySpecs);

      // DALI / DALI DT8 drivers are always flicker-free. Force the preference
      // regardless of the previous filter so the match list stays honest.
      if (isDaliDimming(merged.dimmingPreference)) {
        merged.flickerPreference = DALI_FLICKER_PREFERENCE;
      }

      // CV keeps the LED voltage fixed and sizes the load from the LED
      // datasheet, so a typed power level is not applicable.
      if (merged.driveType === 'CV') {
        merged.powerCapW = null;
        merged.maxAllowedPower_W = null;
      }

      // If unit changed without explicit ratingValue, smartly convert value to prevent 1000x jump
      if (partial.ratingUnit && partial.ratingUnit !== state.ledProfile.ratingUnit && partial.ratingValue === undefined) {
        const v = merged.voltageV || 39;
        if (partial.ratingUnit === 'mA/m') {
          // W/m -> mA/m: (W/m / V) * 1000
          merged.ratingValue = Math.round(((state.ledProfile.powerDensityWm ?? 20) / v) * 1000);
        } else {
          // mA/m -> W/m: (mA/m * V) / 1000
          merged.ratingValue = (v * (state.ledProfile.ratingValue ?? 600)) / 1000;
        }
      }

      // Keep powerDensityWm synchronized
      if (merged.ratingUnit === 'W/m') {
        merged.powerDensityWm = merged.ratingValue;
      } else {
        merged.powerDensityWm = Number(((merged.voltageV * merged.ratingValue) / 1000).toFixed(2));
      }
      return { ledProfile: merged, selectedDriverPartNumber: null, selectedComboId: null };
    });
    get().runDriverCalculation();
  },

  selectLedItem: (led) => {
    set((state) => {
      let ratingValue = state.ledProfile.ratingValue;
      let ratingUnit: RatingUnit = 'W/m';
      let powerDensityWm = state.ledProfile.powerDensityWm;

      if (led.wPerM !== null) {
        ratingValue = led.wPerM;
        ratingUnit = 'W/m';
        powerDensityWm = led.wPerM;
      } else if (led.wPiece !== null && led.lengthMm && led.lengthMm > 0) {
        ratingValue = Number((led.wPiece / (led.lengthMm / 1000.0)).toFixed(2));
        ratingUnit = 'W/m';
        powerDensityWm = ratingValue;
      }

      const merged: LedProfile = {
        ...state.ledProfile,
        ledTypeMode: 'catalog',
        selectedLedId: led.id,
        selectedLed: led,
        voltageV: led.voltage.vLo,
        voltageVHi: led.voltage.vHi,
        driveType: led.driveType,
        ratingUnit,
        ratingValue,
        powerDensityWm,
      };

      return { ledProfile: merged, selectedDriverPartNumber: null, selectedComboId: null };
    });
    get().runDriverCalculation();
  },

  selectProfileItem: (profileItem) => {
    set((state) => ({
      // Clearance belongs to the previous cavity; keep it only when it still
      // leaves usable room in the newly chosen profile.
      ledProfile: sanitizeProfileClearance({
        ...state.ledProfile,
        selectedProfileId: profileItem.name,
        selectedProfile: profileItem,
      }),
      selectedDriverPartNumber: null,
      selectedComboId: null,
    }));
    get().runDriverCalculation();
  },

  setDriverLocationMode: (mode) => {
    set((state) => ({
      ledProfile: {
        ...state.ledProfile,
        driverLocation: mode,
      },
      selectedDriverPartNumber: null,
      selectedComboId: null,
    }));
    get().runDriverCalculation();
  },

  saveCurrentProfile: (customName) => {
    const { ledProfile, requestedLengthMm } = get();
    const profName = ledProfile.selectedProfileId || ledProfile.selectedProfile?.name || 'CustomProfile';
    const ledName = ledProfile.ledTypeMode === 'catalog' && ledProfile.selectedLedId
      ? ledProfile.selectedLedId
      : 'CustomLED';
    const autoName = `${profName} / ${ledName} / ${requestedLengthMm} mm`;
    const profileToSave: LedProfile = {
      ...ledProfile,
      name: customName?.trim() || autoName,
    };
    const updated = saveNamedProfile(profileToSave);
    set({ ledProfile: profileToSave, savedProfiles: updated });
  },

  loadProfile: (profile) => {
    const ratingValue = profile.ratingValue ?? profile.powerDensityWm ?? 20;
    const ratingUnit = profile.ratingUnit ?? 'W/m';
    const driveType = profile.driveType ?? 'CC';
    const voltageV = profile.voltageV ?? 39;

    const selectedLedId = profile.selectedLedId || null;
    const selectedLed = selectedLedId ? ALL_LEDS.find((l: LedItem) => l.id === selectedLedId) || null : null;
    const selectedProfileId = profile.selectedProfileId || 'LPL2';
    const selectedProfile = ALL_PROFILES.find((p) => p.name === selectedProfileId) || null;

    let sanitized: LedProfile = {
      ...DEFAULT_LED_PROFILE,
      ...profile,
      selectedLedId,
      selectedLed,
      selectedProfileId,
      selectedProfile,
      driveType,
      voltageV,
      voltageVHi: profile.voltageVHi ?? voltageV,
      ratingUnit,
      ratingValue,
      powerDensityWm: ratingUnit === 'W/m' ? ratingValue : Number(((voltageV * ratingValue) / 1000).toFixed(2)),
    };
    sanitized = sanitizeProfileClearance(clampCatalogVoltage(sanitized, get().inventorySpecs));
    set({ ledProfile: sanitized, selectedDriverPartNumber: null, selectedComboId: null });
    get().runDriverCalculation();
  },

  deleteProfile: (id) => {
    const updated = deleteNamedProfile(id);
    set({ savedProfiles: updated });
  },

  driverResult: null,
  driverCalculationStatus: 'idle',
  selectedDriverPartNumber: null,
  setSelectedDriverPartNumber: (partNumber) => set({ selectedDriverPartNumber: partNumber, selectedComboId: null }),
  selectedComboId: null,
  setSelectedComboId: (id) => set({ selectedComboId: id, selectedDriverPartNumber: null }),

  teamStockConfig: loadTeamStockConfig(),
  teamStockLedger: loadCachedLedger(),
  teamStockSnapshot: snapshotFromLedger(loadCachedLedger()),
  teamStockStatus: loadTeamStockConfig().enabled ? 'idle' : 'off',
  teamStockError: null,
  teamStockLastSyncAt: null,
  teamStockPendingCount: loadPendingOps().length,

  configureTeamStock: (patch) => {
    const previous = get().teamStockConfig;
    const next = { ...previous, ...patch };
    saveTeamStockConfig(next);
    set({ teamStockConfig: next, teamStockStatus: next.enabled ? get().teamStockStatus : 'off' });
    if (next.enabled && !previous.enabled) {
      void get().syncTeamStock({ seedIfEmpty: true });
    } else if (!next.enabled) {
      set({ teamStockStatus: 'off', teamStockError: null });
    }
  },

  syncTeamStock: async () => {
    const config = get().teamStockConfig;
    if (!config.enabled) {
      set({ teamStockStatus: 'off' });
      return;
    }
    set({ teamStockStatus: 'syncing', teamStockError: null });
    try {
      let result = await pullLedger(config);
      let ledger = result.ledger;

      // First run on a new shared ledger: publish the stock quantities this PC
      // already knows about, so everyone starts from the same numbers.
      if (Object.keys(ledger.onHand).length === 0) {
        const seed = makeSeedOp(config, get().inventoryDrivers);
        enqueueStockOps([seed]);
        const flushed = await flushPendingOps(config);
        if (flushed) {
          ledger = flushed.ledger;
        }
      }

      const currentOverrides = get().driverStockOverrides;
      const nextOverrides = { ...currentOverrides, ...ledger.onHand };
      const nextDrivers = applyDriverStockOverrides(ALL_DRIVERS, nextOverrides, get().driverStockMetadata);
      const stockChanged = !sameStockAvailability(get().inventoryDrivers, nextDrivers);
      saveCachedLedger(ledger);
      set({
        teamStockLedger: ledger,
        teamStockSnapshot: snapshotFromLedger(ledger),
        teamStockStatus: 'idle',
        teamStockLastSyncAt: Date.now(),
        teamStockPendingCount: loadPendingOps().length,
        ...(stockChanged
          ? { driverStockOverrides: nextOverrides, inventoryDrivers: nextDrivers }
          : {}),
      });
      if (stockChanged && get().workspaceMode === 'driver') {
        get().runDriverCalculation();
      }
    } catch (error) {
      set({
        teamStockStatus: 'error',
        teamStockError:
          error instanceof Error ? error.message : 'Could not reach the team stock ledger.',
        teamStockPendingCount: loadPendingOps().length,
      });
    }
  },

  reserveDriverStock: (partNumber, qty, owner, note = '', hours) => {
    const config = get().teamStockConfig;
    const availability = get().getDriverAvailability(partNumber);
    const requested = Math.max(1, Math.round(qty));
    const quantity = Math.min(requested, Math.max(0, availability.free));
    if (quantity <= 0) return;
    const op = makeReserveOp(config, partNumber, quantity, owner, note, hours ?? config.defaultReserveHours);
    const ledger = applyStockOps(get().teamStockLedger, [op]);
    saveCachedLedger(ledger);
    enqueueStockOps([op]);
    set({
      teamStockLedger: ledger,
      teamStockSnapshot: snapshotFromLedger(ledger),
      teamStockPendingCount: loadPendingOps().length,
    });
    if (get().workspaceMode === 'driver') get().runDriverCalculation();
    if (config.enabled) void get().syncTeamStock();
  },

  releaseDriverReservation: (reservationId) => {
    const config = get().teamStockConfig;
    const op = makeReleaseOp(config, reservationId);
    const ledger = applyStockOps(get().teamStockLedger, [op]);
    saveCachedLedger(ledger);
    enqueueStockOps([op]);
    set({
      teamStockLedger: ledger,
      teamStockSnapshot: snapshotFromLedger(ledger),
      teamStockPendingCount: loadPendingOps().length,
    });
    if (get().workspaceMode === 'driver') get().runDriverCalculation();
    if (config.enabled) void get().syncTeamStock();
  },

  publishCurrentStock: () => {
    const config = get().teamStockConfig;
    const items: Record<string, number> = {};
    for (const driver of get().inventoryDrivers) {
      if (typeof driver.stock === 'number' && Number.isFinite(driver.stock)) {
        items[driver.partNumber] = driver.stock;
      }
    }
    const op = makeSetOnHandOp(config, items);
    const ledger = applyStockOps(get().teamStockLedger, [op]);
    saveCachedLedger(ledger);
    enqueueStockOps([op]);
    set({
      teamStockLedger: ledger,
      teamStockSnapshot: snapshotFromLedger(ledger),
      teamStockPendingCount: loadPendingOps().length,
    });
    if (config.enabled) void get().syncTeamStock();
  },

  getDriverAvailability: (partNumber) => {
    const config = get().teamStockConfig;
    const ledger = get().teamStockLedger;
    const driver = get().inventoryDrivers.find((item) => item.partNumber === partNumber);
    const active = reservationsForPart(ledger, partNumber);
    let reservedByOthers = 0;
    let ownReserved = 0;
    for (const reservation of active) {
      if (reservation.deviceId === config.deviceId) ownReserved += reservation.qty;
      else reservedByOthers += reservation.qty;
    }
    const onHand = ledger.onHand[partNumber] ?? driver?.stock ?? 0;
    return {
      onHand,
      reservedByOthers,
      ownReserved,
      available: Math.max(0, onHand - reservedByOthers),
      free: Math.max(0, onHand - reservedByOthers - ownReserved),
    };
  },

  runDriverCalculation: () => {
    cancelDriverMatch();
    const {
      calculationResult,
      selectedOptionId,
      requestedLengthMm,
      driverLengthMm,
      quantityRequested,
      ledProfile,
      inventorySpecs,
      inventoryFamilies,
      inventoryDrivers,
      inventoryOverrides,
      workspaceMode,
      teamStockLedger,
      teamStockConfig,
    } = get();

    // The driver finder only runs inside the Driver Selection workspace.
    if (workspaceMode !== 'driver') {
      set({ driverResult: null, driverCalculationStatus: 'idle', selectedDriverPartNumber: null, selectedComboId: null, activeArrangement: null });
      return;
    }

    let targetOption: FixtureOption | undefined;
    if (calculationResult) {
      if (selectedOptionId === calculationResult.atOrBelow.id) {
        targetOption = calculationResult.atOrBelow;
      } else if (selectedOptionId === calculationResult.atOrAbove.id) {
        targetOption = calculationResult.atOrAbove;
      } else {
        targetOption = calculationResult.closest;
      }
    }

    // Driver workspace: only the LED length matters, the cascade is not used.
    let effectiveLengthMm = 0;
    let fixtureLengthMm = requestedLengthMm;
    if (workspaceMode === 'driver') {
      effectiveLengthMm = driverLengthMm > 0 ? driverLengthMm : 1120;
      fixtureLengthMm = effectiveLengthMm;
    } else if (targetOption) {
      fixtureLengthMm = targetOption.achievedLengthMm;
      effectiveLengthMm = ledProfile.lengthBasis === 'fixture'
        ? targetOption.achievedLengthMm
        : targetOption.moduleSumMm;
    } else {
      effectiveLengthMm = requestedLengthMm;
    }

    if (effectiveLengthMm <= 0) {
      set({
        driverResult: null,
        driverCalculationStatus: 'idle',
        selectedDriverPartNumber: null,
        selectedComboId: null,
        activeArrangement: null,
      });
      return;
    }

    let activeArrangement: ArrangementResult | null = null;
    let args: Parameters<typeof matchDrivers> | undefined;
    const profileToUse: LedProfile = { ...ledProfile };
    const stockIndex = buildDriverStockIndex(inventoryDrivers, teamStockLedger, teamStockConfig);
    const driversWithAvailability = withStockAvailability(inventoryDrivers, stockIndex);

    if (ledProfile.ledTypeMode === 'catalog') {
      const targetSpecId = ledProfile.selectedSpecId || ledProfile.selectedLedId || 'IS-LB-0012';
      const selectedSpec = findCatalogSpec(inventorySpecs, targetSpecId);

      let family: LedFamily | null = ledProfile.selectedFamilyId
        ? inventoryFamilies.find((f) => f.familyId === ledProfile.selectedFamilyId) || null
        : selectedSpec
        ? familyForSpec(inventoryFamilies, selectedSpec.partNumber)
        : null;

      const initialFamily = family;
      const spec = selectedSpec
        || (initialFamily
          ? inventorySpecs.find((s) => initialFamily.subparts.some((sp) => sp.specId === s.partNumber))
          : undefined)
        || inventorySpecs[0];

      if (spec) {
        const selectedFamily = family;
        const familyHoldsSpec =
          selectedFamily &&
          selectedFamily.subparts.some((sp) => sp.specId === spec.partNumber || sp.partNumber === spec.partNumber);
        if (!familyHoldsSpec) {
          family = familyForSpec(inventoryFamilies, spec.partNumber);
        }
        const selectedVariant = spec.cctVariants.find((variant) => variant.partNumber === targetSpecId);
        const profileForCalculation = selectedVariant
          ? { ...ledProfile, selectedCct: selectedVariant.cct }
          : ledProfile;

        const evaluated = prepareSpecMatch(
          profileForCalculation,
          spec,
          family,
          inventoryOverrides[spec.partNumber] ?? null,
          effectiveLengthMm,
          fixtureLengthMm,
          quantityRequested,
          inventorySpecs,
          driversWithAvailability
        );
        activeArrangement = evaluated.arrangement;
        args = evaluated.args;
      }
    } else {
      // Custom LED mode
      const v = ledProfile.voltageV || (ledProfile.driveType === 'CV' ? 24 : 39);
      // powerDensityWm is always stored in W/m, even when the operator typed mA/m.
      const ratedW = ledProfile.powerDensityWm && ledProfile.powerDensityWm > 0
        ? ledProfile.powerDensityWm
        : ledProfile.ratingUnit === 'mA/m'
          ? (v * (ledProfile.ratingValue || 0)) / 1000
          : (ledProfile.ratingValue || 20);
      // Typed power is W/m, so total power and current scale with LED length.
      // CV is datasheet-driven (power not editable); CC may use a typed cap.
      const driveWm = ledProfile.driveType === 'CV'
        ? ratedW
        : ledProfile.maxAllowedPower_W && ledProfile.maxAllowedPower_W > 0
          ? Math.min(ledProfile.maxAllowedPower_W, ratedW)
          : ratedW;
      const pEff = driveWm * (effectiveLengthMm / 1000);
      const exactCurrent_mA = v > 0 ? (pEff / v) * 1000 : 0;
      const totalCurrent_mA = Math.round(exactCurrent_mA);
      const defaultLoadCap = ledProfile.driveType === 'CV' ? LOAD_CV_MAX : LOAD_CC_MAX;
      const maxLoadingPercent = typeof ledProfile.maxLoadingPercent === 'number' && Number.isFinite(ledProfile.maxLoadingPercent)
        ? Math.max(1, Math.min(defaultLoadCap, ledProfile.maxLoadingPercent))
        : defaultLoadCap;
      const minDriverRating_W = pEff / (maxLoadingPercent / 100);

      profileToUse.voltageV = v;
      profileToUse.maxLoadingPercent = maxLoadingPercent;
      profileToUse.voltageVHi = ledProfile.voltageVHi || v;
      profileToUse.maxAllowedPower_W = null;
      profileToUse.ratingValue = driveWm;
      profileToUse.powerDensityWm = driveWm;

      const overrideCalculation: DriverCurrentCalculation = {
        lengthMm: effectiveLengthMm,
        lengthM: Number((effectiveLengthMm / 1000).toFixed(3)),
        lengthBasis: ledProfile.lengthBasis,
        voltageV: v,
        ratingUnit: 'W/m',
        ratingValue: ratedW,
        powerDensityWm: driveWm,
        currentPerM: (driveWm / v) * 1000,
        totalCurrent_mA,
        exactCurrent_mA,
        totalPower_W: pEff,
        calculatedPower_W: pEff,
        designPower_W: profileToUse.powerCapW && profileToUse.powerCapW > 0
          ? Math.min(pEff, profileToUse.powerCapW)
          : pEff,
        ratedPower_W: ratedW * (effectiveLengthMm / 1000),
        powerCapW: profileToUse.powerCapW ?? null,
        minDriverRating_W,
        maxLoadingPercent,
      };

      args = [
        profileToUse,
        effectiveLengthMm,
        fixtureLengthMm,
        driversWithAvailability,
        Math.max(1, quantityRequested),
        true,
        overrideCalculation,
        null,
      ];
    }

    if (!args) {
      set({
        activeArrangement,
        driverResult: null,
        driverCalculationStatus: 'idle',
        selectedDriverPartNumber: null,
        selectedComboId: null,
      });
      return;
    }

    const applyResult = (result: DriverFinderResult) => {
      const { selectedComboId, selectedDriverPartNumber: currentSelected } = get();
      const isStillFeasible = currentSelected && (
        result.feasibleDrivers.some((d) => d.driver.partNumber === currentSelected)
        || result.unlistedSizeDrivers.some((d) => d.driver.partNumber === currentSelected)
        || result.unverifiedDrivers?.some((d) => d.driver.partNumber === currentSelected)
        || result.splitFallback?.matchingDrivers.some((d) => d.driver.partNumber === currentSelected)
      );
      const comboStillValid = selectedComboId && result.familyCombos?.some((c) => c.id === selectedComboId);
      set({
        activeArrangement,
        driverResult: result,
        driverCalculationStatus: 'idle',
        selectedDriverPartNumber: isStillFeasible ? currentSelected : null,
        selectedComboId: comboStillValid ? selectedComboId : null,
      });
    };
    if (typeof Worker === 'undefined') {
      applyResult(matchDrivers(...args));
      return;
    }
    // Keep the previous matches on screen while the worker recalculates. This
    // avoids the list flashing empty (and losing scroll position) on every edit.
    set({ activeArrangement, driverCalculationStatus: 'calculating' });
    const request = args;
    pendingMatch = setTimeout(() => {
      const fail = () => {
        cancelDriverMatch();
        set({ driverCalculationStatus: 'error' });
      };
      try {
        const worker = new Worker(new URL('../algorithm/driverMatch.worker.ts', import.meta.url), { type: 'module' });
        matchWorker = worker;
        worker.onmessage = (event: MessageEvent<DriverFinderResult>) => {
          if (worker !== matchWorker) return;
          cancelDriverMatch();
          applyResult(event.data);
        };
        worker.onerror = worker.onmessageerror = () => {
          if (worker === matchWorker) fail();
        };
        worker.postMessage(request);
      } catch {
        fail();
      }
    }, 120);
  },

  // Stage 2: Driver Selection Drawing Schedule (kept separate from LED Calculator dispatches)
  drawingFixtures: [],
  addCurrentToDrawingTable: () => {
    const {
      calculationResult,
      selectedOptionId,
      drawingNo,
      driverDrawingNo,
      cct,
      cri,
      requestedLengthMm,
      quantityRequested,
      driverResult,
      selectedDriverPartNumber,
      selectedComboId,
      drawingFixtures,
      workspaceMode,
      driverLengthMm,
      ledProfile,
      inventorySpecs,
      inventoryDrivers,
      driverStockOverrides,
      teamStockConfig,
      teamStockLedger,
    } = get();
    const isDriverMode = workspaceMode === 'driver';
    if (isDriverMode && get().driverCalculationStatus !== 'idle') return;
    if (!calculationResult && !(isDriverMode && driverResult)) return;

    let targetOption: FixtureOption | null = null;
    if (!isDriverMode && calculationResult) {
      targetOption = calculationResult.closest;
      if (selectedOptionId === calculationResult.atOrBelow.id) {
        targetOption = calculationResult.atOrBelow;
      } else if (selectedOptionId === calculationResult.atOrAbove.id) {
        targetOption = calculationResult.atOrAbove;
      }
    }

    const combo = driverResult?.familyCombos?.find((c) => c.id === selectedComboId) || null;
    const candidate = driverResult?.feasibleDrivers.find(
      (d) => d.driver.partNumber === selectedDriverPartNumber
    ) || driverResult?.unlistedSizeDrivers.find(
      (d) => d.driver.partNumber === selectedDriverPartNumber
    ) || driverResult?.unverifiedDrivers?.find(
      (d) => d.driver.partNumber === selectedDriverPartNumber
    ) || driverResult?.splitFallback?.matchingDrivers.find(
      (d) => d.driver.partNumber === selectedDriverPartNumber
    ) || (!selectedComboId ? driverResult?.bestMatch || driverResult?.splitFallback?.bestMatch : undefined);

    const qty = Math.max(1, quantityRequested || 1);
    const splitCount = combo ? combo.driverCount : candidate?.splitCount ?? 1;
    const isSplit = splitCount > 1;
    const arrangement = get().activeArrangement;
    const runLengthMm = isDriverMode ? driverLengthMm : requestedLengthMm;
    const achievedLengthMm = targetOption?.achievedLengthMm ?? arrangement?.achievedLengthMm ?? runLengthMm;
    const activeTag = (isDriverMode ? driverDrawingNo : drawingNo) || '1001';

    // Deduct allocated driver stock live and snapshot Before / Remaining per part
    const nextDrivers = inventoryDrivers.map((d) => ({ ...d }));
    const nextOverrides = { ...driverStockOverrides };
    const driverDemands: { partNumber: string; qtyNeeded: number }[] = combo
      ? combo.members.map((m) => ({ partNumber: m.driver.partNumber, qtyNeeded: m.count * qty }))
      : candidate
      ? [{ partNumber: candidate.driver.partNumber, qtyNeeded: splitCount * qty }]
      : [];

    const driverStockAllocations: NonNullable<DrawingFixtureItem['driverStockAllocations']> = [];
    const stockOps: StockOp[] = [];
    for (const demand of driverDemands) {
      const driver = nextDrivers.find((d) => d.partNumber === demand.partNumber);
      let dispatchId: string | undefined;
      const activeReservations = reservationsForPart(teamStockLedger, demand.partNumber);
      const reservedByOthers = activeReservations
        .filter((reservation) => reservation.deviceId !== teamStockConfig.deviceId)
        .reduce((sum, reservation) => sum + reservation.qty, 0);
      const onHand = teamStockLedger.onHand[demand.partNumber] ?? driver?.stock ?? null;
      const stockBefore = onHand;
      // Never take stock that another user has reserved.
      const usable = onHand === null ? 0 : Math.max(0, onHand - reservedByOthers);
      const deductedQty = Math.min(usable, demand.qtyNeeded);
      const stockAfter = stockBefore !== null ? Math.max(0, stockBefore - deductedQty) : null;
      if (driver && stockAfter !== null) {
        driver.stock = stockAfter;
        nextOverrides[driver.partNumber] = stockAfter;
      }
      if (deductedQty > 0) {
        const ownReservation = activeReservations.find(
          (reservation) => reservation.deviceId === teamStockConfig.deviceId
        );
        const consumeOp = makeConsumeOp(teamStockConfig, demand.partNumber, deductedQty, {
          reservationId: ownReservation?.id,
          tag: activeTag,
          owner: teamStockConfig.userName,
        });
        stockOps.push(consumeOp);
        dispatchId = consumeOp.dispatch?.id;
      }
      driverStockAllocations.push({
        partNumber: demand.partNumber,
        driverName: driver?.driverName || '',
        qtyNeeded: demand.qtyNeeded,
        deductedQty,
        stockBefore,
        stockAfter,
        dispatchId,
      });
    }
    const nextLedger = stockOps.length > 0 ? applyStockOps(teamStockLedger, stockOps) : teamStockLedger;
    if (stockOps.length > 0) {
      saveCachedLedger(nextLedger);
      enqueueStockOps(stockOps);
    }

    const newFixture: DrawingFixtureItem = {
      id: `fix-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      source: isDriverMode ? 'driver' : 'led',
      ledSpec: buildLedSpecSnapshot(inventorySpecs, ledProfile),
      tag: activeTag,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      requestedLengthMm: runLengthMm,
      quantity: qty,
      ledLengthMm: targetOption?.moduleSumMm ?? arrangement?.achievedLengthMm ?? runLengthMm,
      fixtureLengthMm: achievedLengthMm,
      cct: (isDriverMode ? ledProfile.selectedCct : cct) || cct || '3000K',
      cri: cri || '90',
      selectedOptionTitle: targetOption?.title ?? 'Driver Selection Run',
      bom: arrangement?.subparts || [],
      arrangementMode: arrangement?.arrangementMode,
      topology: arrangement?.topology,
      overrunMm: arrangement?.overrunMm,
      voltageV: arrangement?.voltageV || driverResult?.calculation.voltageV,
      selectedDriverPartNumber: combo ? comboLabel(combo) : candidate?.driver.partNumber,
      selectedDriver: combo ? combo.members[0]?.driver : candidate?.driver,
      loadPercent: combo ? combo.worstLoadPercent : candidate?.loadPercent,
      splitCount,
      totalCurrent_mA: !combo && isSplit && driverResult?.splitFallback
        ? driverResult.splitFallback.maxCurrentPerDriver_mA
        : driverResult?.calculation.totalCurrent_mA,
      totalPower_W: !combo && isSplit && driverResult?.splitFallback
        ? driverResult.splitFallback.maxPowerPerDriver_W
        : driverResult?.calculation.totalPower_W,
      driverCombo: combo ? comboSnapshot(combo) : undefined,
      driverCurrents: combo ? undefined : candidate?.candidateGroups?.map(group => ({
        needMa: group.currentNeed_mA, setMa: group.setMa,
      })),
      driverStockAllocations,
    };

    const nextTag = nextDrawingTag(activeTag);
    set({
      drawingFixtures: [...drawingFixtures, newFixture],
      inventoryDrivers: nextDrivers,
      driverStockOverrides: nextOverrides,
      teamStockLedger: nextLedger,
      teamStockSnapshot: snapshotFromLedger(nextLedger),
      teamStockPendingCount: loadPendingOps().length,
      ...(isDriverMode ? { driverDrawingNo: nextTag } : { drawingNo: nextTag }),
    });
    if (teamStockConfig.enabled) void get().syncTeamStock();
    if (isDriverMode) {
      get().runDriverCalculation();
    }
  },

  updateDrawingFixtureDriver: (id, driverPartNumber) => {
    set((state) => {
      const target = state.drawingFixtures.find((f) => f.id === id);
      if (!target) return state;

      const config = state.teamStockConfig;
      const stockOps: StockOp[] = [];
      const nextDrivers = state.inventoryDrivers.map((d) => ({ ...d }));
      const nextOverrides = { ...state.driverStockOverrides };

      // Restore previous deductions from this row
      for (const alloc of target.driverStockAllocations || []) {
        if (alloc.deductedQty <= 0) continue;
        const prevDrv = nextDrivers.find((d) => d.partNumber === alloc.partNumber);
        if (prevDrv && prevDrv.stock !== null) {
          prevDrv.stock += alloc.deductedQty;
          nextOverrides[prevDrv.partNumber] = prevDrv.stock;
        }
        stockOps.push(makeRestoreOp(config, alloc.partNumber, alloc.deductedQty, alloc.dispatchId));
      }
      const ledgerAfterRestore = applyStockOps(state.teamStockLedger, stockOps);

      const qtyNeeded = (target.splitCount || 1) * (target.quantity || 1);
      const newDriver = nextDrivers.find((d) => d.partNumber === driverPartNumber);
      const activeReservations = reservationsForPart(ledgerAfterRestore, driverPartNumber);
      const reservedByOthers = activeReservations
        .filter((reservation) => reservation.deviceId !== config.deviceId)
        .reduce((sum, reservation) => sum + reservation.qty, 0);
      const onHand = ledgerAfterRestore.onHand[driverPartNumber] ?? newDriver?.stock ?? null;
      const stockBefore = onHand;
      const usable = onHand === null ? 0 : Math.max(0, onHand - reservedByOthers);
      const deductedQty = Math.min(usable, qtyNeeded);
      const stockAfter = stockBefore !== null ? Math.max(0, stockBefore - deductedQty) : null;
      if (newDriver && stockAfter !== null) {
        newDriver.stock = stockAfter;
        nextOverrides[newDriver.partNumber] = stockAfter;
      }
      let newDispatchId: string | undefined;
      if (deductedQty > 0) {
        const ownReservation = activeReservations.find(
          (reservation) => reservation.deviceId === config.deviceId
        );
        const consumeOp = makeConsumeOp(config, driverPartNumber, deductedQty, {
          reservationId: ownReservation?.id,
          tag: target.tag,
          owner: config.userName,
        });
        stockOps.push(consumeOp);
        newDispatchId = consumeOp.dispatch?.id;
      }
      const nextLedger = applyStockOps(state.teamStockLedger, stockOps);
      if (stockOps.length > 0) {
        saveCachedLedger(nextLedger);
        enqueueStockOps(stockOps);
      }

      const totalP = target.totalPower_W || 0;
      const newLoad = newDriver?.ratedPower && totalP > 0
        ? Number(((totalP / newDriver.ratedPower) * 100).toFixed(1))
        : target.loadPercent;

      return {
        inventoryDrivers: nextDrivers,
        driverStockOverrides: nextOverrides,
        teamStockLedger: nextLedger,
        teamStockSnapshot: snapshotFromLedger(nextLedger),
        teamStockPendingCount: loadPendingOps().length,
        drawingFixtures: state.drawingFixtures.map((f) => {
          if (f.id !== id) return f;
          return {
            ...f,
            selectedDriverPartNumber: driverPartNumber,
            selectedDriver: newDriver || f.selectedDriver,
            loadPercent: newLoad,
            driverCombo: undefined,
            driverCurrents: undefined,
            driverStockAllocations: newDriver
              ? [{
                  partNumber: driverPartNumber,
                  driverName: newDriver.driverName || '',
                  qtyNeeded,
                  deductedQty,
                  stockBefore,
                  stockAfter,
                  dispatchId: newDispatchId,
                }]
              : [],
          };
        }),
      };
    });
    if (get().teamStockConfig.enabled) void get().syncTeamStock();
    if (get().workspaceMode === 'driver') {
      get().runDriverCalculation();
    }
  },

  updateDrawingFixtureQuantity: (id, quantity) => {
    const nextQuantity = Math.max(1, Math.min(1000, Math.floor(quantity) || 1));
    set((state) => {
      const target = state.drawingFixtures.find((f) => f.id === id);
      if (!target || target.quantity === nextQuantity) return state;

      const config = state.teamStockConfig;
      const stockOps: StockOp[] = [];
      const nextDrivers = state.inventoryDrivers.map((d) => ({ ...d }));
      const nextOverrides = { ...state.driverStockOverrides };

      // Give back the stock this row previously held, then re-deduct it at the
      // new quantity. This keeps the ledger and the BOM in step.
      for (const alloc of target.driverStockAllocations || []) {
        if (alloc.deductedQty <= 0) continue;
        const previousDriver = nextDrivers.find((d) => d.partNumber === alloc.partNumber);
        if (previousDriver && previousDriver.stock !== null) {
          previousDriver.stock += alloc.deductedQty;
          nextOverrides[previousDriver.partNumber] = previousDriver.stock;
        }
        stockOps.push(makeRestoreOp(config, alloc.partNumber, alloc.deductedQty, alloc.dispatchId));
      }
      const ledgerAfterRestore = applyStockOps(state.teamStockLedger, stockOps);

      // Drivers used per single fixture, by part number.
      const perFixtureCounts = new Map<string, number>();
      if (target.driverCombo) {
        for (const member of target.driverCombo.members) {
          perFixtureCounts.set(
            member.partNumber,
            (perFixtureCounts.get(member.partNumber) || 0) + member.count
          );
        }
      } else if (target.selectedDriverPartNumber) {
        perFixtureCounts.set(target.selectedDriverPartNumber, target.splitCount || 1);
      }
      if (perFixtureCounts.size === 0) {
        for (const alloc of target.driverStockAllocations || []) {
          const perFixture = target.quantity > 0 ? alloc.qtyNeeded / target.quantity : 0;
          if (perFixture > 0) perFixtureCounts.set(alloc.partNumber, perFixture);
        }
      }

      const nextAllocations: NonNullable<DrawingFixtureItem['driverStockAllocations']> = [];
      for (const [partNumber, perFixture] of perFixtureCounts) {
        const qtyNeeded = perFixture * nextQuantity;
        const driver = nextDrivers.find((d) => d.partNumber === partNumber);
        const activeReservations = reservationsForPart(ledgerAfterRestore, partNumber);
        const reservedByOthers = activeReservations
          .filter((reservation) => reservation.deviceId !== config.deviceId)
          .reduce((sum, reservation) => sum + reservation.qty, 0);
        const onHand = ledgerAfterRestore.onHand[partNumber] ?? driver?.stock ?? null;
        const stockBefore = onHand;
        const usable = onHand === null ? 0 : Math.max(0, onHand - reservedByOthers);
        const deductedQty = Math.min(usable, qtyNeeded);
        const stockAfter = stockBefore !== null ? Math.max(0, stockBefore - deductedQty) : null;
        if (driver && stockAfter !== null) {
          driver.stock = stockAfter;
          nextOverrides[partNumber] = stockAfter;
        }
        let dispatchId: string | undefined;
        if (deductedQty > 0) {
          const ownReservation = activeReservations.find(
            (reservation) => reservation.deviceId === config.deviceId
          );
          const consumeOp = makeConsumeOp(config, partNumber, deductedQty, {
            reservationId: ownReservation?.id,
            tag: target.tag,
            owner: config.userName,
          });
          stockOps.push(consumeOp);
          dispatchId = consumeOp.dispatch?.id;
        }
        nextAllocations.push({
          partNumber,
          driverName: driver?.driverName || '',
          qtyNeeded,
          deductedQty,
          stockBefore,
          stockAfter,
          dispatchId,
        });
      }

      const nextLedger = applyStockOps(state.teamStockLedger, stockOps);
      if (stockOps.length > 0) {
        saveCachedLedger(nextLedger);
        enqueueStockOps(stockOps);
      }

      return {
        inventoryDrivers: nextDrivers,
        driverStockOverrides: nextOverrides,
        teamStockLedger: nextLedger,
        teamStockSnapshot: snapshotFromLedger(nextLedger),
        teamStockPendingCount: loadPendingOps().length,
        drawingFixtures: state.drawingFixtures.map((fixture) =>
          fixture.id === id
            ? {
                ...fixture,
                quantity: nextQuantity,
                driverStockAllocations: nextAllocations,
              }
            : fixture
        ),
      };
    });
    if (get().teamStockConfig.enabled) void get().syncTeamStock();
    if (get().workspaceMode === 'driver') {
      get().runDriverCalculation();
    }
  },

  removeDrawingFixture: (id) => {
    set((state) => {
      const target = state.drawingFixtures.find((f) => f.id === id);
      const config = state.teamStockConfig;
      const stockOps: StockOp[] = [];
      const nextDrivers = state.inventoryDrivers.map((d) => ({ ...d }));
      const nextOverrides = { ...state.driverStockOverrides };

      if (target?.driverStockAllocations) {
        for (const alloc of target.driverStockAllocations) {
          if (alloc.deductedQty <= 0) continue;
          const drv = nextDrivers.find((d) => d.partNumber === alloc.partNumber);
          if (drv && drv.stock !== null) {
            drv.stock += alloc.deductedQty;
            nextOverrides[drv.partNumber] = drv.stock;
          }
          stockOps.push(makeRestoreOp(config, alloc.partNumber, alloc.deductedQty, alloc.dispatchId));
        }
      }
      const nextLedger = applyStockOps(state.teamStockLedger, stockOps);
      if (stockOps.length > 0) {
        saveCachedLedger(nextLedger);
        enqueueStockOps(stockOps);
      }

      return {
        inventoryDrivers: nextDrivers,
        driverStockOverrides: nextOverrides,
        teamStockLedger: nextLedger,
        teamStockSnapshot: snapshotFromLedger(nextLedger),
        teamStockPendingCount: loadPendingOps().length,
        drawingFixtures: state.drawingFixtures.filter((f) => f.id !== id),
      };
    });
    if (get().teamStockConfig.enabled) void get().syncTeamStock();
    if (get().workspaceMode === 'driver') {
      get().runDriverCalculation();
    }
  },

  clearDrawingFixtures: () => {
    set((state) => {
      const config = state.teamStockConfig;
      const stockOps: StockOp[] = [];
      const nextDrivers = state.inventoryDrivers.map((d) => ({ ...d }));
      const nextOverrides = { ...state.driverStockOverrides };

      for (const fix of state.drawingFixtures) {
        for (const alloc of fix.driverStockAllocations || []) {
          if (alloc.deductedQty <= 0) continue;
          const drv = nextDrivers.find((d) => d.partNumber === alloc.partNumber);
          if (drv && drv.stock !== null) {
            drv.stock += alloc.deductedQty;
            nextOverrides[drv.partNumber] = drv.stock;
          }
          stockOps.push(makeRestoreOp(config, alloc.partNumber, alloc.deductedQty, alloc.dispatchId));
        }
      }
      const nextLedger = applyStockOps(state.teamStockLedger, stockOps);
      if (stockOps.length > 0) {
        saveCachedLedger(nextLedger);
        enqueueStockOps(stockOps);
      }

      return {
        inventoryDrivers: nextDrivers,
        driverStockOverrides: nextOverrides,
        teamStockLedger: nextLedger,
        teamStockSnapshot: snapshotFromLedger(nextLedger),
        teamStockPendingCount: loadPendingOps().length,
        drawingFixtures: [],
      };
    });
    if (get().teamStockConfig.enabled) void get().syncTeamStock();
    if (get().workspaceMode === 'driver') {
      get().runDriverCalculation();
    }
  },

  runCalculation: () => {
    const { requestedLengthMm, quantityRequested, stock, moduleSizes, optimizationMode, gapToleranceMm, endGapMm } = get();
    if (!requestedLengthMm || requestedLengthMm <= 0) return;

    const result = calculateFixtureOptions(
      requestedLengthMm,
      Math.max(1, quantityRequested),
      stock,
      moduleSizes,
      optimizationMode,
      gapToleranceMm,
      endGapMm
    );

    set({
      calculationResult: result,
      selectedOptionId: result.closest.id,
      selectedDriverPartNumber: null,
      selectedComboId: null,
    });
    if (get().workspaceMode === 'driver') {
      get().runDriverCalculation();
    }
  },

  confirmAndDeduct: (optionToDeduct, quantityToDeduct) => {
    const { calculationResult, selectedOptionId, stock, sessionLog, endGapMm, driverResult, selectedDriverPartNumber, selectedComboId, ledProfile, inventorySpecs } = get();
    if (!calculationResult) return;

    let targetOption = optionToDeduct;
    if (!targetOption) {
      if (selectedOptionId === calculationResult.atOrBelow.id) {
        targetOption = calculationResult.atOrBelow;
      } else if (selectedOptionId === calculationResult.atOrAbove.id) {
        targetOption = calculationResult.atOrAbove;
      } else {
        targetOption = calculationResult.closest;
      }
    }

    if (!targetOption) return;

    const actualQty = quantityToDeduct !== undefined ? quantityToDeduct : targetOption.quantityRequested;
    if (actualQty <= 0) return;

    // Verify stock availability for actualQty
    for (const [sizeStr, count] of Object.entries(targetOption.stockUsedPerFixture)) {
      const size = Number(sizeStr) as ModuleSize;
      if ((count * actualQty) > (stock[size] || 0)) {
        return; // Insufficient stock
      }
    }

    const stockBefore = { ...stock };
    const stockAfter = { ...stock };

    const batchStockUsed: StockInventory = {};
    for (const [sizeStr, count] of Object.entries(targetOption.stockUsedPerFixture)) {
      const size = Number(sizeStr) as ModuleSize;
      const needed = count * actualQty;
      batchStockUsed[size] = needed;
      stockAfter[size] = Math.max(0, (stockAfter[size] || 0) - needed);
    }

    // Strip alternativeBreakdowns from the logged option to prevent storage bloat and UI freezing
    const cleanTargetOption: FixtureOption = { ...targetOption };
    delete cleanTargetOption.alternativeBreakdowns;

    const logOption: FixtureOption = {
      ...cleanTargetOption,
      quantityRequested: actualQty,
      batchStockUsed,
      hasEnoughStockForBatch: true,
    };

    const nextItemNumber = sessionLog.reduce(
      (max, entry) => Math.max(max, entry.itemNumber || 0),
      0
    ) + 1;
    const currentDrawingNo = get().drawingNo || '1001';
    const currentCct = get().cct || '3000K';
    const currentCri = get().cri || '90';

    // Snapshot matched driver info (single driver, identical split, or family combination)
    const combo = driverResult?.familyCombos?.find((c) => c.id === selectedComboId) || null;
    const selectedDriverCand = driverResult?.feasibleDrivers.find(
      (d) => d.driver.partNumber === selectedDriverPartNumber
    ) || driverResult?.bestMatch || driverResult?.splitFallback?.bestMatch;

    const driverQtyPerFixture = combo ? combo.driverCount : selectedDriverCand?.splitCount ?? 1;
    const totalDriverQty = driverQtyPerFixture * actualQty;

    const logId = `log-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const ledSpecSnapshot = buildLedSpecSnapshot(inventorySpecs, ledProfile);
    const logEntry: SessionLogEntry = {
      id: logId,
      itemNumber: nextItemNumber,
      source: 'led',
      ledSpec: ledSpecSnapshot,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      drawingNo: currentDrawingNo,
      cct: currentCct,
      cri: currentCri,
      requestedLengthMm: calculationResult.requestedLengthMm,
      quantity: actualQty,
      mode: calculationResult.mode,
      gapToleranceMm: calculationResult.gapToleranceMm,
      endGapMm,
      selectedOption: logOption,
      stockBefore,
      stockAfter,
      selectedDriverPartNumber: combo ? comboLabel(combo) : selectedDriverCand?.driver.partNumber,
      selectedDriverName: combo
        ? `${combo.familyLabel} ${combo.controlType} family combination`
        : selectedDriverCand?.driver.driverName,
      selectedDriverLoadPercent: combo ? combo.worstLoadPercent : selectedDriverCand?.loadPercent,
      selectedDriverQty: totalDriverQty,
      driverCalculation: driverResult?.calculation,
      splitInfo: combo
        ? `Family combination: ${comboLabel(combo)} (${combo.ratedPowerTotal_W}W rated${combo.savingsW !== null && combo.savingsW > 0 ? `, saves ${combo.savingsW}W` : ''})`
        : driverQtyPerFixture > 1 && driverResult?.splitFallback
        ? `Split across ${driverQtyPerFixture} drivers (${driverResult.splitFallback.averageCurrentPerDriver_mA}mA avg / ${driverResult.splitFallback.maxCurrentPerDriver_mA}mA max; ${driverResult.splitFallback.averagePowerPerDriver_W}W avg / ${driverResult.splitFallback.maxPowerPerDriver_W}W max)`
        : undefined,
      driverCombo: combo ? comboSnapshot(combo) : undefined,
    };

    // Auto-advance drawing number if numeric (any number of digits, e.g. 1 -> 2, 101 -> 102, 1001 -> 1002)
    const nextDrawingNo = nextDrawingTag(currentDrawingNo);

    set({
      stock: stockAfter,
      sessionLog: [...sessionLog, logEntry], // Append chronologically: 1, 2, 3...
      drawingNo: nextDrawingNo,
      selectedDriverPartNumber: null,
      selectedComboId: null,
      currentScreen: 3,
    });

    // Re-evaluate calculation against new remaining stock
    get().runCalculation();
  },

  sessionLog: [],

  undoLogEntry: (id) => {
    const { sessionLog, stock, drawingFixtures, drawingNo } = get();
    const entryToUndo = sessionLog.find((e) => e.id === id);
    if (!entryToUndo) return;

    // Restore batch stock (older saved entries may not carry batchStockUsed)
    const batchStockUsed = entryToUndo.selectedOption.batchStockUsed || {};
    const newStock = { ...stock };
    for (const [sizeStr, count] of Object.entries(batchStockUsed)) {
      const size = Number(sizeStr) as ModuleSize;
      newStock[size] = (newStock[size] || 0) + count;
    }

    const remainingLog = sessionLog.filter((e) => e.id !== id);
    const remainingFixtures = drawingFixtures.filter((fixture) => fixture.sessionLogId !== id);

    // Reuse the removed tag only when it was the latest tag and no remaining row
    // still uses it. Otherwise keep the counter monotonic so tags never collide.
    let nextDrawingNo = drawingNo || '1001';
    const removedTag = entryToUndo.drawingNo || '';
    if (/^\d+$/.test(removedTag) && nextDrawingTag(removedTag) === nextDrawingNo) {
      const removedNum = parseInt(removedTag, 10);
      const stillUsed = [
        ...remainingLog.map((entry) => entry.drawingNo || ''),
        ...remainingFixtures.map((fixture) => fixture.tag || ''),
      ].some((tag) => /^\d+$/.test(tag) && parseInt(tag, 10) >= removedNum);
      if (!stillUsed) nextDrawingNo = removedTag;
    }

    set({
      stock: newStock,
      sessionLog: remainingLog,
      // Keep the optional drawing/BOM table in sync with the dispatch log.
      drawingFixtures: remainingFixtures,
      drawingNo: nextDrawingNo,
    });

    if (get().requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  clearSessionLog: () => {
    // Clearing the dispatch history also removes the drawing rows it created.
    // Stock stays deducted because the physical production already happened.
    set((state) => ({
      sessionLog: [],
      drawingFixtures: state.drawingFixtures.filter((fixture) => !fixture.sessionLogId),
    }));
  },

  resetAll: () => {
    cancelDriverMatch();
    const defaultSizes = [...DEFAULT_MODULE_SIZES];
    const teamLedger = get().teamStockLedger;
    const overrides = { ...teamLedger.onHand };
    set({
      currentScreen: 1,
      moduleSizes: defaultSizes,
      stock: createDefaultStock(defaultSizes),
      drawingNo: '1001',
      driverDrawingNo: '1001',
      cct: '3000K',
      cri: '90',
      requestedLengthMm: 1124,
      quantityRequested: 1,
      optimizationMode: 'stock-specific',
      gapToleranceMm: 3,
      endGapMm: 2,
      calculationResult: null,
      selectedOptionId: null,
      ledProfile: { ...DEFAULT_LED_PROFILE },
      inventoryDrivers: applyDriverStockOverrides(ALL_DRIVERS, overrides, get().driverStockMetadata),
      driverStockOverrides: overrides,
      driverStockUpdatedAt: null,
      driverStockFileName: null,
      driverResult: null,
      driverCalculationStatus: 'idle',
      selectedDriverPartNumber: null,
      selectedComboId: null,
      workspaceMode: 'choose',
      driverLengthMm: 1120,
      drawingFixtures: [],
      sessionLog: [],
    });
    get().runCalculation();
  },
}),
    {
      name: 'led-calculator-storage',
      partialize: (state) => ({
        currentScreen: state.currentScreen,
        moduleSizes: state.moduleSizes,
        stock: state.stock,
        drawingNo: state.drawingNo,
        driverDrawingNo: state.driverDrawingNo,
        cct: state.cct,
        cri: state.cri,
        requestedLengthMm: state.requestedLengthMm,
        quantityRequested: state.quantityRequested,
        optimizationMode: state.optimizationMode,
        gapToleranceMm: state.gapToleranceMm,
        endGapMm: state.endGapMm,
        ledProfile: state.ledProfile,
        driverStockOverrides: state.driverStockOverrides,
        driverStockMetadata: state.driverStockMetadata,
        driverStockUpdatedAt: state.driverStockUpdatedAt,
        driverStockFileName: state.driverStockFileName,
        selectedDriverPartNumber: state.selectedDriverPartNumber,
        selectedComboId: state.selectedComboId,
        workspaceMode: state.workspaceMode,
        driverLengthMm: state.driverLengthMm,
        drawingFixtures: state.drawingFixtures,
        sessionLog: (state.sessionLog || []).slice(-100).map((entry) => {
          if (entry?.selectedOption?.alternativeBreakdowns) {
            const cleanOpt = { ...entry.selectedOption };
            delete cleanOpt.alternativeBreakdowns;
            return { ...entry, selectedOption: cleanOpt };
          }
          return entry;
        }),
      }),
      onRehydrateStorage: () => (state) => {
        if (state) {
          const teamConfig = loadTeamStockConfig();
          const teamLedger = loadCachedLedger();
          state.teamStockConfig = teamConfig;
          state.teamStockLedger = teamLedger;
          state.teamStockSnapshot = snapshotFromLedger(teamLedger);
          state.teamStockStatus = teamConfig.enabled ? 'idle' : 'off';
          state.teamStockPendingCount = loadPendingOps().length;
          state.driverStockOverrides = sanitizeDriverStockOverrides({
            ...state.driverStockOverrides,
            ...teamLedger.onHand,
          });
          state.driverStockMetadata = sanitizeDriverStockMetadata(state.driverStockMetadata);
          state.inventoryDrivers = applyDriverStockOverrides(
            ALL_DRIVERS,
            state.driverStockOverrides,
            state.driverStockMetadata
          );
          if (Array.isArray(state.drawingFixtures)) {
            state.drawingFixtures = state.drawingFixtures.filter(
              (fixture) => fixture && fixture.source !== 'led' && !fixture.sessionLogId
            );
          }
          // Sanitize any existing bloated sessionLog entries in storage from older sessions
          if (Array.isArray(state.sessionLog)) {
            state.sessionLog = state.sessionLog.slice(-100).map((entry) => {
              if (entry?.selectedOption?.alternativeBreakdowns) {
                const cleanOpt = { ...entry.selectedOption };
                delete cleanOpt.alternativeBreakdowns;
                return { ...entry, selectedOption: cleanOpt };
              }
              return entry;
            });
          }
          if (state.ledProfile) {
            const lp = state.ledProfile;
            const ratingValue = lp.ratingValue ?? lp.powerDensityWm ?? 45;
            const ratingUnit = lp.ratingUnit ?? 'W/m';
            const selectedLedId = lp.selectedLedId || DEFAULT_LED_PROFILE.selectedLedId;
            const selectedLed = selectedLedId ? ALL_LEDS.find((l: LedItem) => l.id === selectedLedId) || null : null;
            const selectedProfileId = lp.selectedProfileId || DEFAULT_LED_PROFILE.selectedProfileId;
            const selectedProfile = ALL_PROFILES.find((p) => p.name === selectedProfileId) || null;

            const storedSpecId = lp.selectedSpecId || DEFAULT_LED_PROFILE.selectedSpecId || 'IS-LB-0012';
            const storedVariant = V4_SPECS.flatMap((spec) => spec.cctVariants)
              .find((variant) => variant.partNumber === storedSpecId) || null;
            const catalogSpec = findCatalogSpec(V4_SPECS, storedSpecId);
            const selectedSpecId = catalogSpec?.partNumber || DEFAULT_LED_PROFILE.selectedSpecId || 'IS-LB-0012';
            const driveType = lp.ledTypeMode === 'catalog'
              ? catalogSpec?.driveType || 'CC'
              : lp.driveType || 'CC';
            const hasCatalogVoltageOverride = lp.ledTypeMode === 'catalog' &&
              typeof lp.voltageOverrideV === 'number' && lp.voltageOverrideV > 0;
            const voltageV = hasCatalogVoltageOverride
              ? lp.voltageOverrideV as number
              : lp.ledTypeMode === 'catalog'
              ? catalogSpec?.voltage.vLo || lp.voltageV || 36
              : lp.voltageV || 36;

            const selectedFamilyId = catalogSpec
              ? familyForSpec(V4_FAMILIES, catalogSpec.partNumber)?.familyId ?? null
              : null;

            state.ledProfile = {
              ...DEFAULT_LED_PROFILE,
              ...lp,
              selectedSource: String(lp.selectedSource) === 'CHIP'
                ? DEFAULT_LED_PROFILE.selectedSource
                : lp.selectedSource,
              selectedLedId,
              selectedLed,
              selectedProfileId,
              selectedProfile,
              selectedSpecId,
              selectedFamilyId,
              selectedCct: storedVariant?.cct || lp.selectedCct || DEFAULT_LED_PROFILE.selectedCct,
              driveType,
              voltageV,
              voltageVHi: hasCatalogVoltageOverride
                ? lp.voltageVHi || voltageV
                : lp.ledTypeMode === 'catalog'
                ? catalogSpec?.voltage.vHi || voltageV
                : lp.voltageVHi || voltageV,
              ratingUnit,
              ratingValue,
              powerDensityWm: ratingUnit === 'W/m' ? ratingValue : Number(((voltageV * ratingValue) / 1000).toFixed(2)),
            };
            state.ledProfile = sanitizeProfileClearance(
              clampCatalogVoltage(state.ledProfile, V4_SPECS)
            );
            if (isDaliDimming(state.ledProfile.dimmingPreference)) {
              state.ledProfile.flickerPreference = DALI_FLICKER_PREFERENCE;
            }
          }
          // Defer initial calculation to next event loop tick to ensure hydration is committed
          setTimeout(() => {
            if (state && typeof state.runCalculation === 'function' && state.requestedLengthMm > 0) {
              state.runCalculation();
            }
          }, 0);
        }
      },
      storage: {
        getItem: (name) => {
          try {
            const str = localStorage.getItem(name);
            return str ? JSON.parse(str) : null;
          } catch (e) {
            console.warn('Failed to read from localStorage:', e);
            return null;
          }
        },
        setItem: (name, value) => {
          try {
            localStorage.setItem(name, JSON.stringify(value));
          } catch (e) {
            console.warn('Failed to save to localStorage:', e);
            // If quota is exceeded, strip sessionLog to last 50 entries and retry
            try {
              if (value && typeof value === 'object' && 'state' in value) {
                const s = (value as { state: { sessionLog?: SessionLogEntry[] } }).state;
                if (Array.isArray(s.sessionLog)) {
                  s.sessionLog = s.sessionLog.slice(-50).map((entry) => {
                    if (entry && entry.selectedOption) {
                      const cleanOpt = { ...entry.selectedOption };
                      delete cleanOpt.alternativeBreakdowns;
                      return { ...entry, selectedOption: cleanOpt };
                    }
                    return entry;
                  });
                  localStorage.setItem(name, JSON.stringify(value));
                }
              }
            } catch (retryErr) {
              console.error('LocalStorage write failed even after cleanup:', retryErr);
            }
          }
        },
        removeItem: (name) => {
          try {
            localStorage.removeItem(name);
          } catch (e) {
            console.warn('Failed to remove from localStorage:', e);
          }
        },
      },
    }
  )
);
