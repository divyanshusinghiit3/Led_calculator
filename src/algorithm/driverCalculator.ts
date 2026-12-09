/**
 * src/algorithm/driverCalculator.ts
 * Pure Driver Finder selection, filtering, ranking, physical-fit, data-quality guard,
 * single-filter relaxation, and Why-Not diagnostic engine.
 *
 * Rules:
 * - Drivers pass ONLY if every hard filter passes. Never fall back to a nearest match.
 * - Never parse numbers from DRIVER NAME; use parsed columns only.
 * - Full precision in all intermediate calculations; round only for display.
 * - Steps (mA) is informational only, never a filter.
 * - Family number is for grouping & display only, never for filtering or inferring specs.
 */

import type {
  DriverMasterItem,
  LedProfile,
  NamedLedProfile,
  LedItem,
  DriverCurrentCalculation,
  DriverMatchCandidate,
  SplitDriverRecommendation,
  DriverFinderResult,
  EffectiveDriverLocation,
  ProfileItem,
  LedSpec,
  LedSpecGroup,
  LedFamily,
  DriverExplainDiagnostic,
  DriverExplainRule,
  DriverRuleEvaluation,
  DriverCatalogValidation,
  SingleFilterRelaxation,
  RejectedDriverDiagnostic,
  ArrangementResult,
  DriverGroupRequirements,
} from '../types';

import { canonicalControlType, findFamilyCombos, resolveCcSetpoint, voltageEdgeWarning } from './combinationEngine';
import {
  collectDriverDataWarnings,
  computeEffectiveMaxPowerW,
  normalizeDriverCatalog,
  normalizeDriverRecord,
  validateDriverCatalog,
} from './driverNormalizer';

import {
  LOAD_CC_MAX,
  LOAD_CV_MAX,
  COMFORTABLE_LOAD_MAX,
  MAX_DRIVERS,
  V_MARGIN,
  FIXED_I_TOL,
  CLEARANCE_MM,
  END_ALLOWANCE_MM,
  isDaliDimming,
  DALI_FLICKER_PREFERENCE,
} from '../types';

import ledsData from '../data/leds.json';
import profilesData from '../data/profiles.json';
import driversData from '../data/drivers.json';

export {
  LOAD_CC_MAX,
  LOAD_CV_MAX,
  COMFORTABLE_LOAD_MAX,
  MAX_DRIVERS,
  V_MARGIN,
  FIXED_I_TOL,
  CLEARANCE_MM,
  END_ALLOWANCE_MM,
};

export const V4_SPECS: LedSpec[] = (((ledsData as any).specs || []) as LedSpec[]).filter(
  // CHIP die data is intentionally not a selectable LED source.
  (spec) => String(spec.source) !== 'CHIP'
);
const V4_VISIBLE_PART_NUMBERS = new Set(
  V4_SPECS.flatMap((spec) => [spec.partNumber, ...spec.cctVariants.map((variant) => variant.partNumber)])
);
export const V4_SPEC_GROUPS: LedSpecGroup[] = (((ledsData as any).specGroups || []) as LedSpecGroup[]).filter(
  (group) => String(group.source) !== 'CHIP' && group.memberPartNumbers.some((part) => V4_VISIBLE_PART_NUMBERS.has(part))
);
export const V4_FAMILIES: LedFamily[] = ((ledsData as any).families || []) as LedFamily[];

export const ALL_LEDS: LedItem[] = V4_SPECS.map((s) => ({
  id: s.partNumber,
  name: s.name,
  source: s.source,
  driveType: s.driveType,
  voltage: {
    vLo: s.voltage.vLo || 0,
    vHi: s.voltage.vHi || (s.voltage.vLo || 0),
    isRange: s.voltage.isRange,
    display: s.voltage.display,
  },
  wPerM: s.power.wPerM,
  wPiece: s.power.wPiece,
  lengthMm: s.dimensions.lengthMm,
  widthMm: s.dimensions.widthMm,
  powerBasis: s.power.powerBasis,
  status: s.status === 'ok' ? 'ok' : 'needs_confirm',
  maxRating_mA: s.ratedCurrent_mA,
  cuttingLength_mm: s.cutting.usedCutPitchMm,
  flags: s.flags,
}));

export const ALL_PROFILES: ProfileItem[] = profilesData as ProfileItem[];
export const ALL_DRIVERS: DriverMasterItem[] = normalizeDriverCatalog(driversData as DriverMasterItem[]);
export const DRIVER_CATALOG_VALIDATION: DriverCatalogValidation = validateDriverCatalog(ALL_DRIVERS);

if (!DRIVER_CATALOG_VALIDATION.isValid) {
  throw new Error(`Driver catalog failed load assertions: ${DRIVER_CATALOG_VALIDATION.errors.join(' ')}`);
}

export const VALID_CV_VOLTAGES = [12, 24, 48];

const PROFILES_STORAGE_KEY = 'lightforms_saved_led_profiles_v2';

function fmtNum(val: number, decimals = 1): string {
  if (!Number.isFinite(val)) return '—';
  const rounded = Number(val.toFixed(decimals));
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(decimals).replace(/\.0+$/, '');
}

function allocateExactTotal(total: number, weights: number[], scale?: number): number[] {
  if (weights.length === 0) return [];
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
  if (scale === undefined) {
    const allocations = weightTotal > 0
      ? weights.map((weight) => (total * weight) / weightTotal)
      : weights.map(() => total / weights.length);
    const allocated = allocations.reduce((sum, value) => sum + value, 0);
    allocations[allocations.length - 1] += total - allocated;
    return allocations;
  }

  const totalUnits = Math.round(total * scale);
  if (weightTotal <= 0) {
    const base = Math.floor(totalUnits / weights.length);
    const remainder = totalUnits - base * weights.length;
    return weights.map((_, index) => (base + (index < remainder ? 1 : 0)) / scale);
  }

  const exactUnits = weights.map((weight) => (totalUnits * weight) / weightTotal);
  const units = exactUnits.map(Math.floor);
  const remainder = totalUnits - units.reduce((sum, value) => sum + value, 0);
  const order = exactUnits
    .map((value, index) => ({ index, fraction: value - units[index] }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let index = 0; index < remainder; index++) {
    units[order[index].index]++;
  }
  return units.map((value) => value / scale);
}

export function loadSavedProfiles(): NamedLedProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    console.warn('Failed to load saved profiles from localStorage:', e);
    return [];
  }
}

export function saveNamedProfile(profile: LedProfile, customName?: string): NamedLedProfile[] {
  try {
    const current = loadSavedProfiles();
    const id = `profile-${Date.now()}`;
    const name = customName?.trim() || profile.name || `Profile ${current.length + 1}`;
    const newEntry: NamedLedProfile = {
      ...profile,
      id,
      name,
      updatedAt: new Date().toISOString(),
    };
    const updated = [newEntry, ...current.filter((p) => p.name !== name)];
    localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(updated));
    return updated;
  } catch (e) {
    console.warn('Failed to save profile to localStorage:', e);
    return loadSavedProfiles();
  }
}

export function deleteNamedProfile(id: string): NamedLedProfile[] {
  try {
    const current = loadSavedProfiles();
    const updated = current.filter((p) => p.id !== id);
    localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(updated));
    return updated;
  } catch (e) {
    console.warn('Failed to delete profile from localStorage:', e);
    return loadSavedProfiles();
  }
}

export const DEFAULT_LED_PROFILE: LedProfile = {
  name: 'LPL2 / IS-LB-0012 / 1120 mm',
  ledTypeMode: 'catalog',
  selectedSource: 'ALL',
  selectedVoltageFilter: null,
  selectedFamilyId: 'FAM-TR-LLE',
  selectedSpecId: 'IS-LB-0012',
  selectedCct: '830',
  selectedLedId: 'IS-LB-0012',
  selectedProfileId: 'LPL2',
  selectedProfile: ALL_PROFILES.find((p) => p.name === 'LPL2') || null,
  driverLocation: 'Auto',
  manualSpaceW: null,
  manualSpaceH: null,
  manualSpaceD: null,
  clearanceMm: CLEARANCE_MM,
  customPieceLengthMm: null,
  voltageV: 36,
  voltageVHi: 36,
  ratingUnit: 'W/m',
  ratingValue: 45,
  powerDensityWm: 45,
  driveType: 'CC',
  controlType: 'Any',
  dimmingPreference: 'Any control',
  allowDimmableForNonDim: false,
  flickerPreference: 'Any',
  selv: 'SELV',
  inStockOnly: true,
  isTrackFixture: false,
  lengthBasis: 'led',
  maxAllowedPower_W: null,
  powerCapW: null,
};

// ─── Physical Fit Checks (per driver, never per family) ──────────────

export interface SizeCheckResult {
  fits: boolean;
  sizeChecked: boolean;
  reason: string;
  isUnlisted: boolean;
  cavityUnknown?: boolean;
  spaceUsedPercent: number | null;
  lengthFits: boolean;
  crossSectionFits: boolean;
}

/**
 * Checks if N identical drivers fit physically inside the profile inner space + clearance.
 * Never shares size across a family; checked strictly per driver.
 * Remote bypasses cavity checks; Integral uses the workbook's "Space inside for driver".
 */
export function checkDriverPhysicalFit(
  rawDriver: DriverMasterItem,
  profile: LedProfile,
  fixtureLengthMm: number,
  nDrivers: number = 1
): SizeCheckResult {
  const driver = normalizeDriverRecord(rawDriver);
  const location = profile.driverLocation || 'Auto';
  const profItem = profile.selectedProfile || ALL_PROFILES.find((p) => p.name === profile.selectedProfileId) || null;
  const effLocation: EffectiveDriverLocation =
    location === 'Remote' ? 'Remote' : location === 'Integral' ? 'Integral' : profItem?.effectiveLocation || 'unknown';

  if (location === 'Remote' || effLocation === 'Remote') {
    return {
      fits: true,
      sizeChecked: false,
      reason: 'Size not checked (Remote mounting)',
      isUnlisted: false,
      spaceUsedPercent: null,
      lengthFits: true,
      crossSectionFits: true,
    };
  }

  // The Profiles workbook column G ("Space inside for driver(WXH)") is the
  // authoritative cavity. bodySpace is the same data retained for luminaire
  // categories, so fall back to it for older generated profile files.
  const cavity = profItem?.space && profItem.space.length >= 2
    ? profItem.space
    : profItem?.bodySpace && profItem.bodySpace.length >= 2
      ? profItem.bodySpace
      : null;
  const cavityType = profItem?.space && profItem.space.length >= 2
    ? profItem.spaceType
    : profItem?.bodySpaceType ?? null;

  let rawW: number | null = null;
  let rawH: number | null = null;
  let rawUsableL: number | null = null;
  let isClosed3D = false;

  if (cavity) {
    rawW = cavity[0];
    rawH = cavity[1];
    isClosed3D = cavityType === '3d' || cavity.length >= 3;
    rawUsableL = isClosed3D && cavity.length >= 3
      ? cavity[2]
      : Math.max(0, fixtureLengthMm - 2 * END_ALLOWANCE_MM);
  }

  if (rawW === null || rawH === null) {
    const requiresCavity = effLocation === 'Integral';
    return {
      fits: !requiresCavity,
      sizeChecked: false,
      reason: requiresCavity
        ? 'Integral mounting requires the profile driver-cavity dimensions from the workbook.'
        : 'Size not checked (no profile inner space specified)',
      isUnlisted: false,
      cavityUnknown: true,
      spaceUsedPercent: null,
      lengthFits: !requiresCavity,
      crossSectionFits: !requiresCavity,
    };
  }

  const clearance = Math.max(0, profile.clearanceMm ?? CLEARANCE_MM);
  const innerW = Math.max(0, rawW - clearance);
  const innerH = Math.max(0, rawH - clearance);
  const usableL = Math.max(0, (rawUsableL ?? 0) - clearance);

  if (isClosed3D && nDrivers > 1) {
    return {
      fits: false,
      sizeChecked: true,
      reason: `Closed 3D cavity accepts only 1 driver (N=${nDrivers} requested)`,
      isUnlisted: false,
      spaceUsedPercent: null,
      lengthFits: false,
      crossSectionFits: false,
    };
  }

  const dLen = driver.length ?? driver.dimensionLength ?? null;
  const dWid = driver.width ?? driver.dimensionWidth ?? null;
  const dHgt = driver.height ?? driver.dimensionHeight ?? null;

  if (!driver.sizeKnown || dLen === null || dWid === null || dHgt === null) {
    return {
      fits: false,
      sizeChecked: true,
      reason: `Driver ${driver.partNumber} dimensions are unlisted`,
      isUnlisted: true,
      spaceUsedPercent: null,
      lengthFits: false,
      crossSectionFits: false,
    };
  }

  // Round drivers are normalized to diameter ? diameter ? body height.
  const totalDriversLength = nDrivers * dLen;
  const lengthFits = totalDriversLength <= usableL + 1e-9;
  const widthFits = dWid <= innerW + 1e-9;
  const heightFits = dHgt <= innerH + 1e-9;
  const crossSectionFits = widthFits && heightFits;
  const fits = lengthFits && crossSectionFits;

  const spaceArea = innerW * innerH;
  const drvArea = dWid * dHgt;
  const spaceUsedPercent = spaceArea > 0 && drvArea > 0 ? Number(((drvArea / spaceArea) * 100).toFixed(1)) : null;

  const failures: string[] = [];
  if (!lengthFits) failures.push(`L ${totalDriversLength} mm > usable ${usableL} mm`);
  if (!widthFits) failures.push(`W ${dWid} mm > inner W ${innerW} mm`);
  if (!heightFits) failures.push(`H ${dHgt} mm > inner H ${innerH} mm`);

  return {
    fits,
    sizeChecked: true,
    reason: fits
      ? `Fits (${totalDriversLength}×${dWid}×${dHgt} mm <= ${usableL}×${innerW}×${innerH} mm) OK`
      : `Size ${failures.join(', ')} FAIL`,
    isUnlisted: false,
    spaceUsedPercent,
    lengthFits,
    crossSectionFits,
  };
}

export function checkDriverCombinationPhysicalFit(
  drivers: DriverMasterItem[],
  profile: LedProfile,
  fixtureLengthMm: number
): SizeCheckResult {
  const checks = drivers.map((driver) => checkDriverPhysicalFit(driver, profile, fixtureLengthMm, 1));
  const failed = checks.find((check) => !check.fits);
  if (failed) return failed;
  if (checks.every((check) => !check.sizeChecked)) {
    return checks[0];
  }

  const clearance = Math.max(0, profile.clearanceMm ?? CLEARANCE_MM);
  const profItem = profile.selectedProfile || ALL_PROFILES.find((p) => p.name === profile.selectedProfileId) || null;
  const cavity = profItem?.space && profItem.space.length >= 2
    ? profItem.space
    : profItem?.bodySpace && profItem.bodySpace.length >= 2
      ? profItem.bodySpace
      : null;
  const cavityType = profItem?.space && profItem.space.length >= 2
    ? profItem.spaceType
    : profItem?.bodySpaceType ?? null;
  const rawUsableL = cavity && cavity.length >= 3
    ? cavity[2]
    : Math.max(0, fixtureLengthMm - 2 * END_ALLOWANCE_MM);
  const usableL = Math.max(0, rawUsableL - clearance);

  const isClosed3D = Boolean(cavityType === '3d' || (cavity?.length ?? 0) >= 3);
  if (isClosed3D && drivers.length > 1) {
    return {
      fits: false,
      sizeChecked: true,
      reason: `Closed 3D cavity accepts only 1 driver (${drivers.length} requested)`,
      isUnlisted: false,
      spaceUsedPercent: null,
      lengthFits: false,
      crossSectionFits: true,
    };
  }

  const totalLength = drivers.reduce<number>((sum, drv) => sum + (normalizeDriverRecord(drv).length ?? 0), 0);
  const lengthFits = totalLength <= usableL + 1e-9;
  const usedPercents = checks.map((c) => c.spaceUsedPercent).filter((v): v is number => v !== null);

  return {
    fits: lengthFits,
    sizeChecked: true,
    reason: lengthFits
      ? `Combined length ${totalLength} mm <= usable ${usableL} mm`
      : `Combined length ${totalLength} mm > usable ${usableL} mm FAIL`,
    isUnlisted: false,
    spaceUsedPercent: usedPercents.length > 0 ? Math.max(...usedPercents) : null,
    lengthFits,
    crossSectionFits: true,
  };
}

// ─── Filter Predicates ─────────────────────────────────────────────

/**
 * Exact control type match per Rule 5c:
 * - A dimming request matches ONLY that exact dimming protocol (never Non-Dim, never DALI vs DT8 cross-match).
 * - A Non-Dim request matches ONLY Non-Dim unless allowDimmableForNonDim is enabled.
 * - "Any control" / "Any" / "Not needed" allows any control type.
 */
export function controlTypeMatches(
  preference: string | undefined,
  control: string | null | undefined,
  allowDimmableForNonDim = false
): boolean {
  const rawPref = String(preference || 'Any control').toLowerCase().trim();
  if (!rawPref || rawPref === 'not needed' || rawPref === 'any' || rawPref === 'any control') return true;
  const pref = canonicalControlType(preference);
  const ctrl = canonicalControlType(control);
  if (pref === 'non-dim') {
    return ctrl === 'non-dim' || allowDimmableForNonDim;
  }
  return ctrl === pref;
}

export function flickerMatches(preference: string | undefined, flicker: string | null | undefined): boolean {
  const pref = String(preference || 'Any').toLowerCase().trim();
  if (!pref || pref === 'any') return true;
  return pref === 'flicker-free' ? flicker === 'flicker-free' : flicker === 'flicker';
}

export interface GroupCheckResult {
  groupIndex: number;
  passed: boolean;
  vPassed: boolean;
  iPassed: boolean;
  loadPassed: boolean;
  setMa: number;
  loadPercent: number;
  failureReasons: string[];
}

/**
 * Group evaluation helper (kept aligned with hard CC/CV electrical rules,
 * Steps informational-only, P_max = min(RATED POWER, Imax * Vhi / 1000)).
 */
export function evaluateDriverForGroup(
  rawDriver: DriverMasterItem,
  group: DriverGroupRequirements,
  isCV: boolean,
  _powerCapW: number | null,
  maxLoadPercent?: number | null
): GroupCheckResult {
  const driver = normalizeDriverRecord(rawDriver);
  const failureReasons: string[] = [];
  let vPassed = true;
  let iPassed = true;
  let loadPassed = true;

  const vGroup = group.voltageV;
  const vHiGroup = Math.max(vGroup, group.voltageVHi ?? vGroup);
  const pGroupNeed = group.powerNeed_W;
  const exactIReq = vGroup > 0 ? (pGroupNeed / vGroup) * 1000 : group.currentNeed_mA;
  const pMax = driver.effectiveMaxPowerW ?? computeEffectiveMaxPowerW(driver) ?? 0;
  const ratedPower = driver.ratedPower ?? 0;
  const hardLoadCap = isCV
    ? Math.min(maxLoadPercent ?? LOAD_CV_MAX, LOAD_CV_MAX)
    : Math.min(maxLoadPercent ?? LOAD_CC_MAX, LOAD_CC_MAX);

  if (driver.isQuarantined) {
    failureReasons.push(...(driver.quarantineReasons || ['Quarantined driver.']));
  }

  if (isCV) {
    const vLo = driver.voltageMin;
    const vHi = driver.voltageMax;
    if (vLo === null || vHi === null || Math.abs(vLo - vGroup) > 1e-6 || Math.abs(vHi - vGroup) > 1e-6) {
      vPassed = false;
      failureReasons.push(`CV output ${vLo ?? '—'}${vHi && vHi !== vLo ? `–${vHi}` : ''}V != V_led ${vGroup}V FAIL`);
    }

    const loadPercentExact = pMax > 0 ? (pGroupNeed / pMax) * 100 : Infinity;
    if (pGroupNeed > ratedPower + 1e-9 || pGroupNeed > pMax + 1e-9 || loadPercentExact > hardLoadCap + 1e-9) {
      loadPassed = false;
      failureReasons.push(
        `Power ${fmtNum(pGroupNeed, 2)}W exceeds rated ${ratedPower}W (P_max ${fmtNum(pMax, 2)}W) FAIL`
      );
    }

    return {
      groupIndex: group.groupIndex,
      passed: vPassed && iPassed && loadPassed && !driver.isQuarantined,
      vPassed,
      iPassed,
      loadPassed,
      setMa: exactIReq,
      loadPercent: Number.isFinite(loadPercentExact) ? Number(loadPercentExact.toFixed(1)) : 999,
      failureReasons,
    };
  }

  // CC check:
  const vMin = driver.voltageMin ?? 0;
  const vMax = driver.voltageMax ?? 0;
  if (vGroup < vMin - 1e-9 || vHiGroup > vMax + 1e-9) {
    vPassed = false;
    failureReasons.push(`V ${fmtNum(vGroup)}V outside ${vMin}–${vMax}V FAIL`);
  }

  const iMin = driver.currentMin;
  const iMax = driver.currentMax;
  if (iMin === null || iMax === null || exactIReq < iMin - 1e-9 || exactIReq > iMax + 1e-9) {
    iPassed = false;
    if (iMin !== null && exactIReq < iMin) {
      failureReasons.push(`Imin ${iMin}mA > I_req ${fmtNum(exactIReq)}mA FAIL`);
    } else if (iMax !== null && exactIReq > iMax) {
      failureReasons.push(`Imax ${iMax}mA < I_req ${fmtNum(exactIReq)}mA FAIL`);
    } else {
      failureReasons.push(`I_req ${fmtNum(exactIReq)}mA outside [${iMin ?? '—'}, ${iMax ?? '—'}]mA FAIL`);
    }
  }

  const loadPercentExact = pMax > 0 ? (pGroupNeed / pMax) * 100 : Infinity;
  if (pGroupNeed > pMax + 1e-9 || loadPercentExact > hardLoadCap + 1e-9) {
    loadPassed = false;
    failureReasons.push(
      `P_design ${fmtNum(pGroupNeed, 2)}W > P_max ${fmtNum(pMax, 2)}W (${fmtNum(loadPercentExact)}%) FAIL`
    );
  }

  return {
    groupIndex: group.groupIndex,
    passed: vPassed && iPassed && loadPassed && !driver.isQuarantined,
    vPassed,
    iPassed,
    loadPassed,
    setMa: exactIReq,
    loadPercent: Number.isFinite(loadPercentExact) ? Number(loadPercentExact.toFixed(1)) : 999,
    failureReasons,
  };
}

// ─── Hard Filter Evaluation per Driver ─────────────────────────────

interface SingleEvaluationContext {
  isCob: boolean;
  isCV: boolean;
  vLedLo: number;
  vLedHi: number;
  pDesign: number;
  iReqExact: number;
  /** LED rated current ceiling at the operating voltage, when known. */
  iRatedExact: number;
  profile: LedProfile;
  dimmingPref: string;
  allowDimmableForNonDim: boolean;
  flickerPref: string;
  isTrackFixture: boolean;
  fixtureLengthMm: number;
  batchQuantity: number;
  hardLoadCap: number;
}

interface SingleDriverEvaluation {
  driver: DriverMasterItem;
  passed: boolean;
  effectiveMaxPowerW: number;
  loadExactPercent: number;
  loadDisplayPercent: number;
  isTightLoad: boolean;
  sizeResult: SizeCheckResult;
  ruleChecks: DriverRuleEvaluation[];
  failedRules: DriverRuleEvaluation[];
  summaryLine: string;
  rejectionReasons: string[];
  vPassed: boolean;
  iPassed: boolean;
  loadPassed: boolean;
  matchedNonElectricalFilters: boolean;
  failedCount: number;
  distanceScore: number;
  setMa: number;
  setpointOvershootPercent: number;
  setpointStepMa: number | null;
  isUnverified: boolean;
  unverifiedReasons: string[];
  voltageEdgeWarning: string | null;
  voltageMarginPercent: number | null;
}

function evaluateSingleDriver(
  rawDriver: DriverMasterItem,
  ctx: SingleEvaluationContext,
  nDrivers = 1,
  sectionPowerOverride?: number
): SingleDriverEvaluation {
  const driver = normalizeDriverRecord(rawDriver);
  const { isCV, vLedLo, vLedHi, pDesign, profile, dimmingPref, allowDimmableForNonDim, flickerPref, isTrackFixture } = ctx;
  const pNeed = sectionPowerOverride ?? pDesign;
  const iNeed = isCV
    ? (vLedLo > 0 ? (pNeed / vLedLo) * 1000 : 0)
    : (sectionPowerOverride !== undefined ? (vLedLo > 0 ? (sectionPowerOverride / vLedLo) * 1000 : ctx.iReqExact) : ctx.iReqExact);
  const voltageMarginPercent = driver.voltageMin !== null && driver.voltageMin !== undefined && vLedLo > 0
    ? ((vLedLo - driver.voltageMin) / vLedLo) * 100
    : null;
  const voltageEdge = isCV ? null : voltageEdgeWarning(driver, vLedLo);

  const ruleChecks: DriverRuleEvaluation[] = [];

  // (a1) Quarantine & data quality guard
  const quarantinePassed = !driver.isQuarantined;
  ruleChecks.push({
    rule: 'Data Guard',
    passed: quarantinePassed,
    message: quarantinePassed
      ? 'Specs OK'
      : `Quarantined (${(driver.quarantineReasons || []).join(' ')}) FAIL`,
  });

  // (a2) Application match & Track exclusion
  const driverIsCV = Boolean(driver.isCV);
  const trackBlocked = Boolean(driver.isTrackDriver && !isTrackFixture);
  const typeMatch = isCV === driverIsCV;
  const appPassed = typeMatch && !trackBlocked;
  ruleChecks.push({
    rule: 'Application',
    passed: appPassed,
    message: !typeMatch
      ? `App ${driver.application} != ${isCV ? 'Constant Voltage' : 'Constant Current'} FAIL`
      : trackBlocked
        ? `Track driver (${driver.application}) excluded FAIL`
        : `${driver.application} OK`,
  });

  // (b) SELV match
  let selvPassed = true;
  if (profile.selv && profile.selv !== 'Any') {
    selvPassed = driver.selv === profile.selv;
  }
  ruleChecks.push({
    rule: 'SELV',
    passed: selvPassed,
    message: selvPassed
      ? `${driver.selv || 'Any'} OK`
      : `SELV ${driver.selv || 'unknown'} != ${profile.selv} FAIL`,
  });

  // (c) Control type exact match
  const ctrlPassed = controlTypeMatches(dimmingPref, driver.controlType, allowDimmableForNonDim);
  ruleChecks.push({
    rule: 'Control',
    passed: ctrlPassed,
    message: ctrlPassed
      ? `Control ${driver.controlType || 'Non-Dim'} OK`
      : `Control ${driver.controlType || 'Non-Dim'} != ${dimmingPref} FAIL`,
  });

  // (d1) Flicker match
  const flkPassed = flickerMatches(flickerPref, driver.flicker);
  ruleChecks.push({
    rule: 'Flicker',
    passed: flkPassed,
    message: flkPassed
      ? `Flicker ${driver.flicker || 'unlisted'} OK`
      : `Flicker ${driver.flicker || 'unlisted'} != ${flickerPref} FAIL`,
  });

  // (d2) Stock check: blank is null ("unknown"), 0 is out of stock
  const effStock = driver.availableStock !== undefined ? driver.availableStock : driver.stock;
  const totalNeededQty = nDrivers * ctx.batchQuantity;
  let stockPassed = true;
  if (profile.inStockOnly) {
    const minRequired = nDrivers > 1 ? totalNeededQty : 1;
    stockPassed = typeof effStock === 'number' && effStock >= minRequired;
  }
  ruleChecks.push({
    rule: 'Stock',
    passed: stockPassed,
    message: stockPassed
      ? effStock === null || effStock === undefined
        ? 'Stock unknown OK'
        : `Stock ${effStock} OK`
      : effStock === null || effStock === undefined
        ? 'Stock unknown (in-stock required) FAIL'
        : effStock === 0
          ? 'Out of stock (0) FAIL'
          : `Stock ${effStock} < ${totalNeededQty} needed FAIL`,
  });

  const matchedNonElectricalFilters = quarantinePassed && appPassed && selvPassed && ctrlPassed && flkPassed && stockPassed;

  // (f, g, h) Electrical checks
  const pMax = driver.effectiveMaxPowerW ?? computeEffectiveMaxPowerW(driver) ?? 0;
  const ratedW = driver.ratedPower ?? 0;

  let vPassed = false;
  let iPassed = true;
  let loadPassed = false;
  let electricalDist = 0;
  let setMa = iNeed;
  let setpointOvershootPercent = 0;
  let setpointStepMa: number | null = null;
  let isUnverified = false;
  let unverifiedReasons: string[] = [];
  let loadExactPercent = pMax > 0 ? (pNeed / pMax) * 100 : Infinity;

  if (driverIsCV) {
    // CV only checks: vlo == vhi == V_led exactly, ratedPower >= P_design (and <= loadCap 100%)
    const vLo = driver.voltageMin;
    const vHi = driver.voltageMax;
    vPassed = vLo !== null && vHi !== null && Math.abs(vLo - vLedLo) <= 1e-6 && Math.abs(vHi - vLedHi) <= 1e-6;
    if (!vPassed) {
      electricalDist += vLo !== null ? Math.abs(vLo - vLedLo) / Math.max(1, vLedLo) : 5;
    }

    ruleChecks.push({
      rule: 'Voltage',
      passed: vPassed,
      message: vPassed
        ? `V ${vLo}V == ${vLedLo}V OK`
        : `V ${vLo ?? '—'}${vHi !== null && vHi !== vLo ? `–${vHi}` : ''}V != ${vLedLo}V FAIL`,
    });

    loadExactPercent = pMax > 0 ? (pNeed / pMax) * 100 : Infinity;
    loadPassed = ratedW >= pNeed - 1e-9 && pMax >= pNeed - 1e-9 && loadExactPercent <= ctx.hardLoadCap + 1e-9;
    if (!loadPassed) {
      electricalDist += pNeed > 0 ? Math.abs(pNeed - Math.min(ratedW, pMax)) / pNeed : 5;
    }

    ruleChecks.push({
      rule: 'Power',
      passed: loadPassed,
      message: loadPassed
        ? `P_design ${fmtNum(pNeed, 2)}W <= ${ratedW}W (${fmtNum(loadExactPercent)}%) OK`
        : `P_rated ${ratedW}W < P_design ${fmtNum(pNeed, 2)}W (${fmtNum(loadExactPercent)}%) FAIL`,
    });
  } else {
    // CC only checks:
    // f. Imin <= I_req <= Imax AND a real programming step exists
    // g. vlo <= V_led <= vhi
    // h. actual setpoint power <= P_max (= min(RATED POWER, Imax * Vhi / 1000))
    const vMin = driver.voltageMin;
    const vMax = driver.voltageMax;
    vPassed = vMin !== null && vMax !== null && vLedLo >= vMin - 1e-9 && vLedHi <= vMax + 1e-9;
    if (!vPassed) {
      const gap = vMin !== null && vLedLo < vMin ? vMin - vLedLo : vMax !== null && vLedHi > vMax ? vLedHi - vMax : 50;
      electricalDist += gap / Math.max(1, vLedLo);
    }

    const iMin = driver.currentMin;
    const iMax = driver.currentMax;
    const setpoint = resolveCcSetpoint(
      driver,
      iNeed,
      Number.isFinite(ctx.iRatedExact) && ctx.iRatedExact > 0 ? ctx.iRatedExact : Infinity,
      FIXED_I_TOL * 100,
      ctx.isCob
    );
    iPassed = setpoint.passed;
    if (!setpoint.passed) {
      const gap = iMin !== null && iNeed < iMin ? iMin - iNeed : iMax !== null && iNeed > iMax ? iNeed - iMax : 1000;
      electricalDist += gap / Math.max(1, iNeed);
      ruleChecks.push({
        rule: 'Current',
        passed: false,
        message: setpoint.failureReason || `I_req ${fmtNum(iNeed)} mA cannot be programmed.`,
      });
    } else {
      setMa = setpoint.setMa;
      setpointOvershootPercent = setpoint.overshootPercent;
      setpointStepMa = setpoint.stepMa;
      isUnverified = setpoint.unverified;
      if (isUnverified) {
        unverifiedReasons = ['Programming step unlisted or unverified; confirm setpoint on datasheet.'];
      }
      const overshootNote = setpoint.overshootPercent > 0.05
        ? ` (+${fmtNum(setpoint.overshootPercent, 2)}% above need)`
        : '';
      const stepNote = setpoint.stepMa !== null
        ? `${setpoint.stepMa} mA steps`
        : isUnverified
          ? 'step unverified'
          : 'continuous setting';
      ruleChecks.push({
        rule: 'Current',
        passed: true,
        message: `Set ${fmtNum(setpoint.setMa)} mA (${stepNote}) for I_req ${fmtNum(iNeed)} mA${overshootNote} OK`,
      });
    }

    ruleChecks.push({
      rule: 'Voltage',
      passed: vPassed,
      message: vPassed
        ? `V ${fmtNum(vLedLo)} within ${vMin}–${vMax}V OK`
        : `V ${fmtNum(vLedLo)} outside ${vMin ?? '—'}–${vMax ?? '—'}V FAIL`,
    });

    const setPower = (vLedHi * setMa) / 1000;
    loadExactPercent = pMax > 0 ? (setPower / pMax) * 100 : Infinity;
    loadPassed = pNeed <= pMax + 1e-9 && setPower <= pMax + 1e-9 && loadExactPercent <= ctx.hardLoadCap + 1e-9;
    if (!loadPassed) {
      electricalDist += pNeed > 0 ? Math.abs(pNeed - pMax) / pNeed : 5;
    }

    ruleChecks.push({
      rule: 'Power',
      passed: loadPassed,
      message: loadPassed
        ? `Set ${fmtNum(setMa)} mA → ${fmtNum(setPower, 2)} W at ${fmtNum(vLedHi)} V <= P_max ${fmtNum(pMax, 2)} W (${fmtNum(loadExactPercent)}%) OK`
        : `Set ${fmtNum(setMa)} mA → ${fmtNum(setPower, 2)} W at ${fmtNum(vLedHi)} V > P_max ${fmtNum(pMax, 2)} W (${fmtNum(loadExactPercent)}%) FAIL`,
    });
  }

  // (e) Per-driver size check
  const sizeResult = checkDriverPhysicalFit(driver, profile, ctx.fixtureLengthMm, nDrivers);
  ruleChecks.push({
    rule: 'Size',
    passed: sizeResult.fits,
    message: sizeResult.reason,
  });

  const failedRules = ruleChecks.filter((r) => !r.passed);
  const passed = failedRules.length === 0;
  const isTightLoad = loadExactPercent > COMFORTABLE_LOAD_MAX + 1e-9 && loadExactPercent <= 100 + 1e-9;
  const loadDisplayPercent = Number.isFinite(loadExactPercent) ? Number(loadExactPercent.toFixed(1)) : 999;

  // Build concise Why-Not summary prioritizing current, voltage, power, and failed filter rules
  const orderedSummaryChecks = [
    ...ruleChecks.filter((r) => r.rule === 'Current' || r.rule === 'Voltage' || r.rule === 'Power'),
    ...failedRules.filter((r) => r.rule !== 'Current' && r.rule !== 'Voltage' && r.rule !== 'Power'),
  ];
  const summaryLine = orderedSummaryChecks.map((r) => r.message).join(', ');

  return {
    driver,
    passed,
    effectiveMaxPowerW: pMax,
    loadExactPercent,
    loadDisplayPercent,
    isTightLoad,
    sizeResult,
    ruleChecks,
    failedRules,
    summaryLine,
    rejectionReasons: failedRules.map((r) => r.message),
    vPassed,
    iPassed,
    loadPassed,
    matchedNonElectricalFilters,
    failedCount: failedRules.length,
    distanceScore: electricalDist,
    setMa,
    setpointOvershootPercent,
    setpointStepMa,
    isUnverified,
    unverifiedReasons,
    voltageEdgeWarning: voltageEdge?.message ?? null,
    voltageMarginPercent: voltageMarginPercent !== null && Number.isFinite(voltageMarginPercent)
      ? Number(voltageMarginPercent.toFixed(1))
      : null,
  };
}

// ─── Strict 5-Tier Ranking Comparator (among passing drivers only) ────
// Priority order:
//  1. Fewer drivers split (single-driver preferred)  →  load tier (comfortable first) →
//  2. Lowest total rated power per driver (least oversizing) →
//  3. Smaller driver volume (physically smaller) →
//  4. Higher efficiency (more efficient driver) →
//  5. Part number ascending (deterministic tiebreak)

function singleLoadBand(load: number): number {
  if (load >= 60 && load <= 90) return 0;
  if (load > 40 && load <= 95) return 1;
  return 2;
}

function singleStockRank(tier: DriverMatchCandidate['stockTier'] | undefined): number {
  if (tier === 'healthy') return 0;
  if (tier === 'low') return 1;
  if (tier === 'unlisted') return 2;
  return 3;
}

export function comparePassingCandidates(a: DriverMatchCandidate, b: DriverMatchCandidate): number {
  const nA = a.splitCount ?? 1;
  const nB = b.splitCount ?? 1;

  // CV drivers: the useful "step" is the rated wattage. Choose the smallest
  // rating that still covers the LED load (i.e. the nearest wattage inside the
  // driver's allowed power range), then prefer a higher real load on it.
  if (a.driver.isCV && b.driver.isCV) {
    const stockA = singleStockRank(a.stockTier);
    const stockB = singleStockRank(b.stockTier);
    if (stockA !== stockB) return stockA - stockB;
    if (nA !== nB) return nA - nB;
    const pA = a.driver.ratedPower ?? Infinity;
    const pB = b.driver.ratedPower ?? Infinity;
    if (Math.abs(pA - pB) > 1e-9) return pA - pB;
    const loadA = Number.isFinite(a.loadPercent) ? a.loadPercent : -Infinity;
    const loadB = Number.isFinite(b.loadPercent) ? b.loadPercent : -Infinity;
    if (Math.abs(loadA - loadB) > 1e-9) return loadB - loadA;
    const vA = a.driver.volumeMm3 ?? Infinity;
    const vB = b.driver.volumeMm3 ?? Infinity;
    if (Math.abs(vA - vB) > 1e-9) return vA - vB;
    const eA = a.driver.efficiency ?? -Infinity;
    const eB = b.driver.efficiency ?? -Infinity;
    if (Math.abs(eB - eA) > 1e-9) return eB - eA;
    return a.driver.partNumber.localeCompare(b.driver.partNumber);
  }

  // 1. Prefer a healthy 60–90% load window, then other usable bands.
  const bandA = singleLoadBand(a.loadPercent);
  const bandB = singleLoadBand(b.loadPercent);

  // 2. Prefer stocked drivers, then verified programming steps.
  const stockA = singleStockRank(a.stockTier);
  const stockB = singleStockRank(b.stockTier);
  if (stockA !== stockB) return stockA - stockB;
  const errorA = Math.abs(a.setpointOvershootPercent ?? 0);
  const errorB = Math.abs(b.setpointOvershootPercent ?? 0);
  if (Math.abs(errorA - errorB) > 1e-9) return errorA - errorB;
  if (nA !== nB) return nA - nB;
  const unverifiedA = a.isUnverified ? 1 : 0;
  const unverifiedB = b.isUnverified ? 1 : 0;
  if (unverifiedA !== unverifiedB) return unverifiedA - unverifiedB;

  // 3. Prefer real voltage headroom over a driver sitting at its minimum voltage.
  const edgeA = a.voltageEdgeWarning ? 1 : 0;
  const edgeB = b.voltageEdgeWarning ? 1 : 0;
  if (edgeA !== edgeB) return edgeA - edgeB;
  if (bandA !== bandB) return bandA - bandB;

  // 4. lowest total rated power per driver (least oversizing)
  const pA = (a.driver.ratedPower ?? Infinity) * Math.max(1, nA);
  const pB = (b.driver.ratedPower ?? Infinity) * Math.max(1, nB);
  if (Math.abs(pA - pB) > 1e-9) return pA - pB;

  // 5. stay near an 80% utilization target, then minimize step overshoot.
  const loadFitA = Math.abs(a.loadPercent - 80);
  const loadFitB = Math.abs(b.loadPercent - 80);
  if (Math.abs(loadFitA - loadFitB) > 1e-9) return loadFitA - loadFitB;

  // 6. smaller volume per driver
  const vA = (a.driver.volumeMm3 ?? Infinity) * Math.max(1, nA);
  const vB = (b.driver.volumeMm3 ?? Infinity) * Math.max(1, nB);
  if (Math.abs(vA - vB) > 1e-9) return vA - vB;

  // 7. higher efficiency (more efficient = better)
  const eA = a.driver.efficiency ?? -Infinity;
  const eB = b.driver.efficiency ?? -Infinity;
  if (Math.abs(eB - eA) > 1e-9) return eB - eA;

  // 8. part number ascending (deterministic tiebreak)
  return a.driver.partNumber.localeCompare(b.driver.partNumber);
}

/**
 * Legacy numeric rankScore export for callers inspecting numeric score direction.
 */
export function computeDriverRankScore(
  driver: DriverMasterItem,
  _qtyNeeded: number,
  _dimmingPreference: string,
  _isCV: boolean,
  loadPercent: number,
  _exactSetpoint = false,
  driverCount = 1
): number {
  let score = loadPercent <= COMFORTABLE_LOAD_MAX + 1e-9 ? 1_000_000_000 : 0;
  score -= (driver.ratedPower ?? 1000) * Math.max(1, driverCount) * 1_000_000;
  score -= ((driver.volumeMm3 ?? 5_000_000) * Math.max(1, driverCount)) / 1_000;
  score += (driver.efficiency ?? 0) * 10;
  return score;
}

// ─── CV Multi-Driver Boundary Split (only when no single CV driver passes on power) ──

function buildCvPowerSections(
  n: number,
  ledLengthMm: number,
  vLed: number,
  pDesign: number,
  activeArrangement: ArrangementResult | null
): DriverGroupRequirements[] {
  const pitch =
    activeArrangement?.arrangementMode === 'CUT-TO-LENGTH'
      ? activeArrangement.cutPitchMm || 25
      : activeArrangement?.cutPitchMm || null;

  if (activeArrangement && activeArrangement.subparts.length > 0 && !pitch) {
    // Partition discrete module boundaries
    const flatPieces: { len: number; name: string }[] = [];
    for (const sp of activeArrangement.subparts) {
      for (let c = 0; c < sp.count; c++) {
        flatPieces.push({ len: sp.lengthMm, name: sp.name });
      }
    }
    if (flatPieces.length >= n) {
      const m = flatPieces.length;
      let bestDivs: number[] = [];
      let minMaxLen = Infinity;
      function findDivs(start: number, cur: number[]) {
        if (cur.length === n - 1) {
          const cuts = [-1, ...cur, m - 1];
          let maxL = 0;
          for (let g = 0; g < cuts.length - 1; g++) {
            let sumL = 0;
            for (let i = cuts[g] + 1; i <= cuts[g + 1]; i++) sumL += flatPieces[i].len;
            if (sumL > maxL) maxL = sumL;
          }
          if (maxL < minMaxLen) {
            minMaxLen = maxL;
            bestDivs = [...cur];
          }
          return;
        }
        for (let i = start; i < m - (n - 1 - cur.length); i++) {
          cur.push(i);
          findDivs(i + 1, cur);
          cur.pop();
        }
      }
      findDivs(0, []);
      const cuts = [-1, ...bestDivs, m - 1];
      const sectionLens = [];
      for (let g = 0; g < cuts.length - 1; g++) {
        let len = 0;
        for (let i = cuts[g] + 1; i <= cuts[g + 1]; i++) len += flatPieces[i].len;
        sectionLens.push(len);
      }
      const totalLen = sectionLens.reduce((s, l) => s + l, 0) || 1;
      const powers = allocateExactTotal(pDesign, sectionLens);
      return sectionLens.map((len, g) => ({
        groupIndex: g,
        groupName: `Section ${g + 1} (${len} mm boundary)`,
        pieces: [],
        lengthMm: len,
        voltageV: vLed,
        currentNeed_mA: Math.round((powers[g] / vLed) * 1000),
        currentRated_mA: Math.round((powers[g] / vLed) * 1000),
        powerNeed_W: powers[g],
        powerRated_W: (pDesign * len) / totalLen,
      }));
    }
  }

  if (pitch && pitch > 0 && Math.round(ledLengthMm / pitch) >= n) {
    const totalUnits = Math.round(ledLengthMm / pitch);
    const baseU = Math.floor(totalUnits / n);
    const remU = totalUnits % n;
    const lens = Array.from({ length: n }, (_, g) => (g < remU ? baseU + 1 : baseU) * pitch);
    const powers = allocateExactTotal(pDesign, lens);
    return lens.map((len, g) => ({
      groupIndex: g,
      groupName: `Section ${g + 1} (${len} mm)`,
      pieces: [],
      lengthMm: len,
      voltageV: vLed,
      currentNeed_mA: Math.round((powers[g] / vLed) * 1000),
      currentRated_mA: Math.round((powers[g] / vLed) * 1000),
      powerNeed_W: powers[g],
      powerRated_W: powers[g],
    }));
  }

  return Array.from({ length: n }, (_, g) => ({
    groupIndex: g,
    groupName: `Section ${g + 1}`,
    pieces: [],
    lengthMm: ledLengthMm / n,
    voltageV: vLed,
    currentNeed_mA: Math.round(((pDesign / n) / vLed) * 1000),
    currentRated_mA: Math.round(((pDesign / n) / vLed) * 1000),
    powerNeed_W: pDesign / n,
    powerRated_W: pDesign / n,
  }));
}

// ─── Main Orchestrator ─────────────────────────────────────────────

export interface DriverMatchOptions {
  profile: LedProfile;
  overrideCalculation?: DriverCurrentCalculation | null;
  activeArrangement?: ArrangementResult | null;
  driversList?: DriverMasterItem[];
  profilesList?: ProfileItem[];
  quantity?: number;
}

export function matchDrivers(
  optionsOrProfile: DriverMatchOptions | LedProfile,
  optEffectiveLengthMm?: number,
  optFixtureLengthMm?: number,
  optDriversList?: DriverMasterItem[],
  optQuantity?: number,
  _optIsSandboxed?: boolean,
  optOverrideCalculation?: DriverCurrentCalculation | null,
  optActiveArrangement?: ArrangementResult | null
): DriverFinderResult {
  let profile: LedProfile;
  let activeArrangement: ArrangementResult | null = null;
  let overrideCalculation: DriverCurrentCalculation | null = null;
  let rawDriversList: DriverMasterItem[] = ALL_DRIVERS;
  let profilesList: ProfileItem[] = ALL_PROFILES;
  let batchQuantity = Math.max(1, optQuantity ?? 1);

  if ('profile' in (optionsOrProfile as any)) {
    const opts = optionsOrProfile as DriverMatchOptions;
    profile = opts.profile;
    activeArrangement = opts.activeArrangement ?? null;
    overrideCalculation = opts.overrideCalculation ?? null;
    rawDriversList = opts.driversList || ALL_DRIVERS;
    profilesList = opts.profilesList || ALL_PROFILES;
    batchQuantity = Math.max(1, opts.quantity ?? 1);
  } else {
    profile = optionsOrProfile as LedProfile;
    overrideCalculation = optOverrideCalculation ?? null;
    activeArrangement = optActiveArrangement ?? null;
    if (optDriversList) rawDriversList = optDriversList;
  }

  const driversList = normalizeDriverCatalog(rawDriversList);

  const isCV = profile.driveType === 'CV';
  const dimmingPref = profile.dimmingPreference || profile.controlType || 'Any control';
  const allowDimmableForNonDim = Boolean(profile.allowDimmableForNonDim);
  const flickerPref = isDaliDimming(dimmingPref)
    ? DALI_FLICKER_PREFERENCE
    : (profile.flickerPreference || 'Any');
  const isTrackFixture = Boolean(profile.isTrackFixture);
  const defaultLoadCap = isCV ? LOAD_CV_MAX : LOAD_CC_MAX;
  const loadCapPercent =
    typeof profile.maxLoadingPercent === 'number' && Number.isFinite(profile.maxLoadingPercent)
      ? Math.max(1, Math.min(defaultLoadCap, profile.maxLoadingPercent))
      : defaultLoadCap;

  const fixtureLengthMm = optFixtureLengthMm || activeArrangement?.achievedLengthMm || optEffectiveLengthMm || overrideCalculation?.lengthMm || 2520;
  const ledLengthMm = overrideCalculation?.lengthMm || activeArrangement?.achievedLengthMm || optEffectiveLengthMm || fixtureLengthMm;
  const voltageV = activeArrangement?.voltageV || overrideCalculation?.voltageV || profile.voltageV;
  const vLedHi = isCV
    ? voltageV
    : Math.max(voltageV, activeArrangement?.voltageVHi ?? profile.voltageVHi ?? voltageV);

  // Full-precision P_calc and P_design calculations:
  const pCalc: number =
    overrideCalculation?.calculatedPower_W ??
    overrideCalculation?.totalPower_W ??
    activeArrangement?.power_W ??
    ((ledLengthMm / 1000) * (profile.powerDensityWm ?? profile.ratingValue ?? 0));

  // The LED nameplate power stays the current ceiling even when the fixture is
  // deliberately driven below its rated W/m.
  const ratedPowerW =
    overrideCalculation?.ratedPower_W !== null &&
    overrideCalculation?.ratedPower_W !== undefined &&
    overrideCalculation.ratedPower_W > 0
      ? overrideCalculation.ratedPower_W
      : pCalc;

  const powerCapW =
    !isCV &&
    profile.powerCapW !== null && profile.powerCapW !== undefined && Number.isFinite(profile.powerCapW) && profile.powerCapW > 0
      ? profile.powerCapW
      : null;

  // CV output holds the LED's nameplate power constant; only the current
  // follows V x I. A leftover CC power cap must not dim a CV fixture.
  const pDesign = !isCV && powerCapW !== null ? Math.min(pCalc, powerCapW) : pCalc;
  const driveReductionPercent =
    powerCapW !== null && pDesign < pCalc - 1e-9 && pCalc > 0
      ? (pDesign / pCalc) * 100
      : null;

  const iReqExact = voltageV > 0 ? (pDesign / voltageV) * 1000 : 0;
  const currentPerMExact = ledLengthMm > 0
    ? (pDesign / (ledLengthMm / 1000) / Math.max(0.001, voltageV)) * 1000
    : 0;

  const calculation: DriverCurrentCalculation = {
    lengthMm: ledLengthMm,
    lengthM: ledLengthMm / 1000.0,
    lengthBasis: profile.lengthBasis,
    voltageV,
    ratingUnit: overrideCalculation?.ratingUnit ?? profile.ratingUnit,
    ratingValue: overrideCalculation?.ratingValue ?? profile.ratingValue,
    powerDensityWm: ledLengthMm > 0 && (!activeArrangement || activeArrangement.topology !== 'single')
      ? pDesign / (ledLengthMm / 1000)
      : (overrideCalculation?.powerDensityWm ?? profile.powerDensityWm),
    currentPerM: overrideCalculation && powerCapW === null
      ? overrideCalculation.currentPerM
      : currentPerMExact,
    totalCurrent_mA: Math.round(iReqExact),
    exactCurrent_mA: iReqExact,
    totalPower_W: pDesign,
    calculatedPower_W: pCalc,
    designPower_W: pDesign,
    powerCapW,
    driveReductionPercent,
    minDriverRating_W: pDesign / (loadCapPercent / 100),
    maxLoadingPercent: loadCapPercent,
  };

  const ctx: SingleEvaluationContext = {
    isCob: Boolean(activeArrangement?.calculationTrace?.cobCurrent),
    isCV,
    vLedLo: voltageV,
    vLedHi,
    pDesign,
    iReqExact,
    iRatedExact: activeArrangement?.calculationTrace
      ? activeArrangement.calculationTrace.iRatedTotal_mA
      : (ratedPowerW > 0 && voltageV > 0 ? (ratedPowerW * 1000) / voltageV : Infinity),
    profile,
    dimmingPref,
    allowDimmableForNonDim,
    flickerPref,
    isTrackFixture,
    fixtureLengthMm,
    batchQuantity,
    hardLoadCap: loadCapPercent,
  };

  // Evaluate every driver once (single-driver mode N=1)
  const evals = driversList.map((d) => evaluateSingleDriver(d, ctx, 1));

  let matchedFilters = 0;
  let matchedVoltage = 0;
  let disqualifiedByCurrent = 0;
  let disqualifiedByPowerLoad = 0;

  const passingEvals: SingleDriverEvaluation[] = [];
  const rejectedEvals: SingleDriverEvaluation[] = [];
  let electricalBestIgnoringSize: DriverMatchCandidate | null = null;
  const unlistedSizeDrivers: DriverMatchCandidate[] = [];

  const toCandidate = (ev: SingleDriverEvaluation, n = 1, groups?: DriverGroupRequirements[]): DriverMatchCandidate => {
    const d = ev.driver;
    const effStock = d.availableStock !== undefined ? d.availableStock : d.stock;
    const totalNeeded = n * batchQuantity;
    const loadPct = ev.loadDisplayPercent;
    const isTight = ev.loadExactPercent > COMFORTABLE_LOAD_MAX + 1e-9 && ev.loadExactPercent <= 100 + 1e-9;
    const loadTier = isTight ? 'tight' : 'comfortable';
    const prefix = n > 1 ? `${n} × ` : '';

    return {
      driver: d,
      loadPercent: loadPct,
      effectiveMaxPowerW: ev.effectiveMaxPowerW,
      isTightLoad: isTight,
      loadTier,
      isWithinLoad: true,
      isAtEdgeCurrent: isTight,
      stockTier: effStock === null || effStock === undefined
        ? 'unlisted'
        : effStock >= totalNeeded
          ? 'healthy'
          : effStock > 0
            ? 'low'
            : 'shortage',
      fitSentence: `${prefix}${d.partNumber} (Family ${d.familyNumber ?? '—'}, ${d.controlType || 'Non-Dim'}, ${d.ratedPower}W, ${loadPct}% load${isTight ? ' tight' : ''}, stock ${effStock ?? 'unknown'})`,
      notes: ev.rejectionReasons,
      flags: [...(d.flags || []), ...(isTight ? [`Tight load (${loadPct}% > 90%)`] : [])],
      fitsProfile: ev.sizeResult.fits,
      sizeChecked: ev.sizeResult.sizeChecked,
      spaceUsedPercent: ev.sizeResult.spaceUsedPercent,
      sizeReason: ev.sizeResult.reason,
      candidateGroups: (groups || [{
        groupIndex: 0,
        groupName: 'Fixture',
        pieces: [],
        lengthMm: ledLengthMm,
        voltageV,
        currentNeed_mA: Math.round(iReqExact),
        currentRated_mA: Number.isFinite(ctx.iRatedExact) ? Math.round(ctx.iRatedExact) : Math.round(iReqExact),
        powerNeed_W: pDesign,
        powerRated_W: Number.isFinite(ratedPowerW) && ratedPowerW > 0 ? ratedPowerW : pCalc,
      }]).map((g) => {
        const groupSetMa = groups
          ? (isCV ? (g.powerNeed_W / g.voltageV) * 1000 : ev.setMa)
          : (isCV ? (g.powerNeed_W / g.voltageV) * 1000 : ev.setMa);
        const groupNeedMa = groups && isCV
          ? (g.powerNeed_W / g.voltageV) * 1000
          : (isCV ? (g.powerNeed_W / g.voltageV) * 1000 : iReqExact);
        const groupPower = (g.voltageV * groupSetMa) / 1000;
        return {
          groupIndex: g.groupIndex,
          voltageV: g.voltageV,
          currentNeed_mA: groupNeedMa,
          setMa: groupSetMa,
          loadPercent: ev.effectiveMaxPowerW > 0 ? Number(((groupPower / ev.effectiveMaxPowerW) * 100).toFixed(1)) : loadPct,
          isWithinLoad: true,
          vPassed: ev.vPassed,
          iPassed: ev.iPassed,
          loadPassed: ev.loadPassed,
        };
      }),
      efficiency: d.efficiency,
      isProgrammable: !isCV && (d.currentMin ?? 0) < (d.currentMax ?? 0),
      isFixedCurrent: !isCV && d.currentMin !== null && d.currentMin === d.currentMax,
      setMa: ev.setMa,
      ratedCurrent_mA: Number.isFinite(ctx.iRatedExact) ? ctx.iRatedExact : null,
      setpointOvershootPercent: ev.setpointOvershootPercent,
      voltageEdgeWarning: ev.voltageEdgeWarning,
      voltageMarginPercent: ev.voltageMarginPercent,
      isUnverified: ev.isUnverified,
      unverifiedReasons: ev.unverifiedReasons,
      softFlags: [
        ...(isTight ? [`Tight (${loadPct}%)`] : []),
        ...(ev.voltageEdgeWarning ? [ev.voltageEdgeWarning] : []),
      ],
      splitCount: n,
      rankScore: computeDriverRankScore(d, totalNeeded, dimmingPref, isCV, loadPct, true, n),
    };
  };

  for (const ev of evals) {
    if (ev.matchedNonElectricalFilters) {
      matchedFilters++;
      if (ev.vPassed) matchedVoltage++;
      if (!ev.iPassed) disqualifiedByCurrent++;
      if (!ev.loadPassed) disqualifiedByPowerLoad++;
    }

    if (ev.matchedNonElectricalFilters && ev.vPassed && ev.iPassed && ev.loadPassed && !ev.sizeResult.fits) {
      const cand = toCandidate(ev, 1);
      if (!electricalBestIgnoringSize || comparePassingCandidates(cand, electricalBestIgnoringSize) < 0) {
        electricalBestIgnoringSize = cand;
      }
      if (ev.sizeResult.isUnlisted) unlistedSizeDrivers.push(cand);
    }

    if (ev.passed) {
      passingEvals.push(ev);
    } else {
      rejectedEvals.push(ev);
    }
  }

  const feasibleDrivers = passingEvals.map((ev) => toCandidate(ev, 1)).sort(comparePassingCandidates);

  // CV only: if NO single driver passes on power, offer N identical drivers (N = ceil(P_design / rated W)), split at module boundaries
  let splitFallback: SplitDriverRecommendation | null = null;
  if (isCV && feasibleDrivers.length === 0 && pDesign > 0) {
    const splitCandidates: DriverMatchCandidate[] = [];
    for (const d of driversList) {
      if (d.isQuarantined || !d.isCV) continue;
      const pMax = d.effectiveMaxPowerW ?? computeEffectiveMaxPowerW(d) ?? 0;
      const ratedW = d.ratedPower ?? 0;
      if (ratedW <= 0 || pMax <= 0) continue;

      const vLo = d.voltageMin;
      const vHi = d.voltageMax;
      if (vLo === null || vHi === null || Math.abs(vLo - voltageV) > 1e-6 || Math.abs(vHi - voltageV) > 1e-6) continue;
      if (d.isTrackDriver && !isTrackFixture) continue;
      if (profile.selv && profile.selv !== 'Any' && d.selv !== profile.selv) continue;
      if (!controlTypeMatches(dimmingPref, d.controlType, allowDimmableForNonDim)) continue;
      if (!flickerMatches(flickerPref, d.flicker)) continue;

      const n = Math.ceil(pDesign / ratedW);
      if (n < 2 || n > 12) continue;

      const effStock = d.availableStock !== undefined ? d.availableStock : d.stock;
      if (profile.inStockOnly && (typeof effStock !== 'number' || effStock < n * batchQuantity)) continue;

      const sizeRes = checkDriverPhysicalFit(d, profile, fixtureLengthMm, n);
      if (!sizeRes.fits) continue;

      const sections = buildCvPowerSections(n, ledLengthMm, voltageV, pDesign, activeArrangement);
      const maxSectionPower = Math.max(...sections.map((s) => s.powerNeed_W));
      if (maxSectionPower > ratedW + 1e-9 || maxSectionPower > pMax + 1e-9) continue;

      const maxLoadPct = (maxSectionPower / pMax) * 100;
      if (maxLoadPct > loadCapPercent + 1e-9) continue;

      const mockEval: SingleDriverEvaluation = {
        driver: d,
        passed: true,
        effectiveMaxPowerW: pMax,
        loadExactPercent: maxLoadPct,
        loadDisplayPercent: Number(maxLoadPct.toFixed(1)),
        isTightLoad: maxLoadPct > COMFORTABLE_LOAD_MAX + 1e-9,
        sizeResult: sizeRes,
        ruleChecks: [],
        failedRules: [],
        summaryLine: '',
        rejectionReasons: [],
        vPassed: true,
        iPassed: true,
        loadPassed: true,
        matchedNonElectricalFilters: true,
        failedCount: 0,
        distanceScore: 0,
        setMa: Math.max(...sections.map((section) => section.currentNeed_mA)),
        setpointOvershootPercent: 0,
        setpointStepMa: null,
        isUnverified: false,
        unverifiedReasons: [],
        voltageEdgeWarning: null,
        voltageMarginPercent: null,
      };
      splitCandidates.push(toCandidate(mockEval, n, sections));
    }

    if (splitCandidates.length > 0) {
      splitCandidates.sort(comparePassingCandidates);
      const bestSplit = splitCandidates[0];
      const splitCount = bestSplit.splitCount || 2;
      splitFallback = {
        splitCount,
        averageCurrentPerDriver_mA: Math.round(iReqExact / splitCount),
        averagePowerPerDriver_W: pDesign / splitCount,
        maxCurrentPerDriver_mA: Math.max(...(bestSplit.candidateGroups || []).map((g) => g.currentNeed_mA)),
        maxPowerPerDriver_W: Math.max(...(bestSplit.candidateGroups || []).map((g) => (g.voltageV * g.setMa) / 1000)),
        matchingDrivers: splitCandidates.slice(0, 5),
        bestMatch: bestSplit,
      };
    }
  }

  const bestMatch = feasibleDrivers[0] ?? null;
  const topAlternatives = feasibleDrivers.slice(1, 5); // 1 recommended + up to 4 alternatives

  // Other passing drivers in the same family as bestMatch (grouping/display only!)
  const sameFamilyPassingDrivers = bestMatch && bestMatch.driver.familyNumber !== null && bestMatch.driver.familyNumber !== undefined
    ? feasibleDrivers.filter(
        (cand) =>
          cand.driver.familyNumber === bestMatch.driver.familyNumber &&
          cand.driver.partNumber !== bestMatch.driver.partNumber
      )
    : [];

  // Nearest 10 rejected drivers ("Why not?")
  const sortedRejected = [...rejectedEvals].sort((a, b) => {
    const aSameApp = Number(Boolean(a.driver.isCV) === isCV && !a.driver.isQuarantined && !(a.driver.isTrackDriver && !isTrackFixture));
    const bSameApp = Number(Boolean(b.driver.isCV) === isCV && !b.driver.isQuarantined && !(b.driver.isTrackDriver && !isTrackFixture));
    if (bSameApp !== aSameApp) return bSameApp - aSameApp;

    const aNonCtrlMatches = Number(!a.driver.isQuarantined && a.vPassed && a.iPassed && a.loadPassed);
    const bNonCtrlMatches = Number(!b.driver.isQuarantined && b.vPassed && b.iPassed && b.loadPassed);
    if (a.failedCount !== b.failedCount) return a.failedCount - b.failedCount;
    if (bNonCtrlMatches !== aNonCtrlMatches) return bNonCtrlMatches - aNonCtrlMatches;
    if (a.distanceScore !== b.distanceScore) return a.distanceScore - b.distanceScore;
    return a.driver.partNumber.localeCompare(b.driver.partNumber);
  });

  const closestRejectedDrivers: RejectedDriverDiagnostic[] = sortedRejected.slice(0, 10).map((ev) => ({
    driver: ev.driver,
    reasons: ev.rejectionReasons,
    failedCount: ev.failedCount,
    summaryLine: ev.summaryLine,
    ruleChecks: ev.ruleChecks,
  }));

  // Single-filter relaxation suggestions when nothing passed
  const relaxationSuggestions: SingleFilterRelaxation[] = [];
  if (feasibleDrivers.length === 0 && !splitFallback) {
    const countWithPatch = (patch: Partial<LedProfile>) => {
      const patchedProfile: LedProfile = { ...profile, ...patch };
      const patchedCtx: SingleEvaluationContext = {
        ...ctx,
        profile: patchedProfile,
        dimmingPref: patchedProfile.dimmingPreference || patchedProfile.controlType || 'Any control',
        allowDimmableForNonDim: Boolean(patchedProfile.allowDimmableForNonDim),
        flickerPref: patchedProfile.flickerPreference || 'Any',
        isTrackFixture: Boolean(patchedProfile.isTrackFixture),
      };
      const matches = driversList
        .map((d) => evaluateSingleDriver(d, patchedCtx, 1))
        .filter((ev) => ev.passed)
        .map((ev) => toCandidate(ev, 1))
        .sort(comparePassingCandidates);
      return matches;
    };

    const candidates: { filterId: SingleFilterRelaxation['filterId']; label: string; description: string; active: boolean; patch: Partial<LedProfile> }[] = [
      {
        filterId: 'allowDimmable',
        label: 'Allow dimmable drivers for Non-Dim',
        description: 'Allow dimmable drivers (DALI / 1-10V / Phase-cut / Casambi) when Non-Dim is selected.',
        active: canonicalControlType(dimmingPref) === 'non-dim' && !allowDimmableForNonDim,
        patch: { allowDimmableForNonDim: true },
      },
      {
        filterId: 'control',
        label: 'Relax control protocol',
        description: `Allow any control type instead of "${dimmingPref}".`,
        active: !['any', 'anycontrol', 'notneeded', ''].includes(String(dimmingPref).toLowerCase().replace(/\s+/g, '')),
        patch: { dimmingPreference: 'Any control', controlType: 'Any' },
      },
      {
        filterId: 'stock',
        label: 'Include out-of-stock drivers',
        description: 'Allow drivers with 0 or unknown stock level.',
        active: Boolean(profile.inStockOnly),
        patch: { inStockOnly: false },
      },
      {
        filterId: 'powerCap',
        label: 'Reduce power cap',
        description: 'Lower the power cap P_cap to allow more drivers to pass the power filter.',
        active: Boolean(profile.powerCapW),
        patch: { powerCapW: null },
      },
      {
        filterId: 'selv',
        label: 'Relax SELV requirement',
        description: `Allow both SELV and Non-SELV instead of "${profile.selv}".`,
        active: Boolean(profile.selv && profile.selv !== 'Any'),
        patch: { selv: 'Any' },
      },
      {
        filterId: 'flicker',
        label: 'Relax flicker requirement',
        description: `Allow any flicker rating instead of "${flickerPref}".`,
        active: Boolean(flickerPref && flickerPref !== 'Any'),
        patch: { flickerPreference: 'Any' },
      },
      {
        filterId: 'size',
        label: 'Switch to Remote mounting',
        description: 'Ignore profile cavity dimensions (mount driver remotely).',
        active: (profile.driverLocation || 'Auto') !== 'Remote',
        patch: { driverLocation: 'Remote' },
      },
      {
        filterId: 'track',
        label: 'Allow Track / Constant Current drivers',
        description: 'Set fixture type to Track luminaire to allow track-rated CC drivers.',
        active: !isTrackFixture && !isCV,
        patch: { isTrackFixture: true },
      },
    ];

    for (const item of candidates) {
      if (!item.active) continue;
      const matches = countWithPatch(item.patch);
      if (matches.length > 0) {
        relaxationSuggestions.push({
          filterId: item.filterId,
          label: item.label,
          description: item.description,
          matchingCount: matches.length,
          examplePartNumber: matches[0].driver.partNumber,
        });
      }
    }
  }

  // Profile size inspection summary
  const profItem = profile.selectedProfile || profilesList.find((p) => p.name === profile.selectedProfileId);
  const location = profile.driverLocation || 'Auto';
  const effLocation: EffectiveDriverLocation =
    location === 'Remote' ? 'Remote' : location === 'Integral' ? 'Integral' : profItem?.effectiveLocation || 'unknown';
  const sampleSizeCheck = driversList[0] ? checkDriverPhysicalFit(driversList[0], profile, fixtureLengthMm, 1) : null;
  const sizeChecked = sampleSizeCheck?.sizeChecked ?? false;
  const effectiveSpace = profItem?.space && profItem.space.length >= 2
    ? profItem.space
    : profItem?.bodySpace && profItem.bodySpace.length >= 2
      ? profItem.bodySpace
      : null;
  const effectiveSpaceType = profItem?.space && profItem.space.length >= 2
    ? profItem.spaceType
    : profItem?.bodySpaceType || null;
  const needsRemote = feasibleDrivers.length === 0 && !splitFallback && electricalBestIgnoringSize !== null && !electricalBestIgnoringSize.fitsProfile;

  const availableCvVoltages = isCV
    ? Array.from(
        new Set(
          driversList
            .filter((d) => d.isCV && !d.isQuarantined)
            .map((d) => d.voltageMin)
            .filter((v): v is number => typeof v === 'number')
        )
      ).sort((a, b) => a - b)
    : undefined;

  const explainDiagnostic = bestMatch
    ? explainDriver(bestMatch.driver.partNumber, profile, activeArrangement, driversList, fixtureLengthMm, calculation)
    : null;

  // ── Same-family combination layouts ───────────────────────────────
  // Each driver powers its own LED section. This is the safety net when no
  // single model covers the whole run, and it also surfaces cheaper splits.
  const arrangementCutPitch: number | null = activeArrangement
    ? activeArrangement.arrangementMode === 'CUT-TO-LENGTH'
      ? activeArrangement.cutPitchMm || 25
      : activeArrangement.arrangementMode === 'MODULAR+CUT' &&
          activeArrangement.topology !== 'series-add' &&
          (activeArrangement.cutPitchMm || 0) > 0
        ? activeArrangement.cutPitchMm ?? null
        : null
    : null;

  const comboPiecePower = new Map<string, number>();
  for (const piece of activeArrangement?.calculationTrace?.pieces ?? []) {
    comboPiecePower.set(`${piece.partNumber}|${piece.lengthMm}|${piece.isCutPiece}`, piece.ratedW);
  }

  const comboPieces = activeArrangement &&
    activeArrangement.topology !== 'series-add' &&
    arrangementCutPitch === null
    ? activeArrangement.subparts.flatMap((subpart) =>
        Array.from({ length: Math.max(1, subpart.count) }, () => ({
          lengthMm: subpart.lengthMm,
          partNumber: subpart.partNumber,
          name: subpart.name,
          isCutPiece: subpart.isCutPiece,
          cct: subpart.cct,
          powerW: comboPiecePower.get(`${subpart.partNumber}|${subpart.lengthMm}|${subpart.isCutPiece}`) ?? null,
        }))
      )
    : null;

  const comboBaselineRatedW = bestMatch
    ? (bestMatch.splitCount ?? 1) * (bestMatch.driver.ratedPower || 0)
    : null;

  // Combination candidates must pass the same non-electrical gates as a single
  // driver: drive type, control protocol, flicker, track and SELV.
  const comboDrivers = driversList.filter((driver) => {
    if (driver.isQuarantined) return false;
    if (Boolean(driver.isCV) !== isCV) return false;
    if (driver.isTwoChannel) return false;
    if (!controlTypeMatches(dimmingPref, driver.controlType, allowDimmableForNonDim)) return false;
    if (!flickerMatches(flickerPref, driver.flicker)) return false;
    if (driver.isTrackDriver && !isTrackFixture) return false;
    if (
      profile.selv &&
      profile.selv !== 'Any' &&
      driver.selv &&
      ((profile.selv === 'SELV' && driver.selv !== 'SELV') ||
        (profile.selv === 'Non-SELV' && driver.selv === 'SELV'))
    ) {
      return false;
    }
    return true;
  });

  // CV always has the split fallback above for multi-driver layouts; the
  // family search is a CC safety net and is prohibitively slow for CV because
  // every driver can serve any section current from zero.
  const familyCombos = isCV || activeArrangement?.topology === 'series-add'
    ? []
    : findFamilyCombos({
        isCob: ctx.isCob,
        drivers: comboDrivers,
        isCV,
        loadCapPercent,
        voltageV: activeArrangement?.voltageV || voltageV,
        voltageVHi: activeArrangement?.voltageVHi ?? vLedHi,
        totalNeed_mA: iReqExact,
        totalRated_mA: activeArrangement?.calculationTrace
          ? activeArrangement.calculationTrace.iRatedTotal_mA
          : ratedPowerW * 1000 / voltageV,
        fixtureLengthMm: ledLengthMm,
        pieces: comboPieces,
        cutPitchMm: arrangementCutPitch,
        batchQuantity,
        // Combination layouts are a planning aid. Show every electrically
        // valid layout and mark stock shortages on the card instead of hiding
        // models that are only short for a large fixture quantity. Single-
        // driver matches still honour the out-of-stock filter.
        inStockOnly: false,
        baselineRatedW: comboBaselineRatedW,
        sizeOk: (parts) => checkDriverCombinationPhysicalFit(parts, profile, fixtureLengthMm).fits,
      });

  return {
    calculation,
    feasibleDrivers,
    bestMatch,
    topAlternatives,
    sameFamilyPassingDrivers,
    splitFallback,
    diagnostics: {
      totalDrivers: driversList.length,
      matchedFilters,
      matchedVoltage,
      disqualifiedByCurrent,
      disqualifiedByPowerLoad,
      availableCvVoltages,
      closestRejectedDrivers,
    },
    electricalBestIgnoringSize,
    sizeRejectionReason: electricalBestIgnoringSize?.sizeReason || null,
    unlistedSizeDrivers,
    unverifiedDrivers: [],
    effectiveLocation: effLocation,
    needsRemote,
    sizeChecked,
    sizeNotCheckedReason: sizeChecked ? null : sampleSizeCheck?.reason || 'Size not checked',
    effectiveSpace,
    effectiveSpaceType,
    activeClearanceMm: Math.max(0, profile.clearanceMm ?? CLEARANCE_MM),
    activeEndAllowanceMm: END_ALLOWANCE_MM,
    fixtureLengthMm,
    explainDiagnostic,
    familyCombos,
    comboBaselineRatedW,
    dataWarnings: collectDriverDataWarnings(driversList),
    relaxationSuggestions,
    catalogValidation: validateDriverCatalog(ALL_DRIVERS),
  };
}

// ─── Interactive Rule-by-Rule Explainer ─────────────────────────────

export function explainDriver(
  partNumber: string,
  profile: LedProfile,
  arrangement: ArrangementResult | null,
  driversList: DriverMasterItem[] = ALL_DRIVERS,
  optFixtureLengthMm?: number,
  optCalc?: DriverCurrentCalculation | null
): DriverExplainDiagnostic {
  const rawDriver = driversList.find(
    (d) => d.partNumber.toLowerCase() === partNumber.toLowerCase().trim()
  );

  if (!rawDriver) {
    return {
      partNumber,
      driverName: 'Not found',
      overallPassed: false,
      overallReason: `Driver part number "${partNumber}" does not exist in catalog.`,
      rules: [],
    };
  }

  const isCV = profile.driveType === 'CV';
  const vLed = optCalc?.voltageV || arrangement?.voltageV || profile.voltageV;
  const pCalc = optCalc?.calculatedPower_W ?? arrangement?.power_W ?? 50.4;
  const pCap = profile.powerCapW ?? optCalc?.powerCapW ?? null;
  const pDesign = pCap && pCap > 0 ? Math.min(pCalc, pCap) : pCalc;
  const iReqExact = optCalc?.exactCurrent_mA ?? (vLed > 0 ? (pDesign / vLed) * 1000 : 0);
  const fixtureLengthMm = optFixtureLengthMm || arrangement?.achievedLengthMm || optCalc?.lengthMm || 2520;
  const defaultLoadCap = isCV ? LOAD_CV_MAX : LOAD_CC_MAX;
  const hardLoadCap =
    typeof profile.maxLoadingPercent === 'number' && Number.isFinite(profile.maxLoadingPercent)
      ? Math.max(1, Math.min(defaultLoadCap, profile.maxLoadingPercent))
      : defaultLoadCap;

  const ev = evaluateSingleDriver(
    rawDriver,
    {
      isCob: Boolean(arrangement?.calculationTrace?.cobCurrent),
      isCV,
      vLedLo: vLed,
      vLedHi: Math.max(vLed, arrangement?.voltageVHi ?? profile.voltageVHi ?? vLed),
      pDesign,
      iReqExact,
      iRatedExact: arrangement?.calculationTrace
        ? arrangement.calculationTrace.iRatedTotal_mA
        : (optCalc?.ratedPower_W && optCalc.ratedPower_W > 0 && vLed > 0
          ? (optCalc.ratedPower_W * 1000) / vLed
          : (pCalc > 0 && vLed > 0 ? (pCalc * 1000) / vLed : Infinity)),
      profile,
      dimmingPref: profile.dimmingPreference || profile.controlType || 'Any control',
      allowDimmableForNonDim: Boolean(profile.allowDimmableForNonDim),
      flickerPref: profile.flickerPreference || 'Any',
      isTrackFixture: Boolean(profile.isTrackFixture),
      fixtureLengthMm,
      batchQuantity: 1,
      hardLoadCap,
    },
    1
  );

  const rules: DriverExplainRule[] = ev.ruleChecks.map((rc) => ({
    ruleName: rc.rule,
    passed: rc.passed,
    detail: rc.message,
    numbers: rc.rule === 'Power'
      ? `P_design=${fmtNum(pDesign, 2)}W, P_max=${fmtNum(ev.effectiveMaxPowerW, 2)}W, Load=${fmtNum(ev.loadExactPercent)}%`
      : rc.rule === 'Current'
        ? `I_req=${fmtNum(iReqExact)}mA, Range=${ev.driver.currentMin ?? '—'}–${ev.driver.currentMax ?? '—'}mA`
        : rc.rule === 'Voltage'
          ? `V_led=${fmtNum(vLed)}V, Range=${ev.driver.voltageRaw || `${ev.driver.voltageMin}–${ev.driver.voltageMax}V`}`
          : rc.message,
  }));

  return {
    partNumber: ev.driver.partNumber,
    driverName: ev.driver.driverName,
    overallPassed: ev.passed,
    overallReason: ev.passed
      ? `${ev.driver.partNumber} passes all hard filters at ${ev.loadDisplayPercent}% load${ev.isTightLoad ? ' (tight)' : ''}.`
      : `${ev.driver.partNumber} fails ${ev.failedCount} rule(s): ${ev.rejectionReasons.join('; ')}`,
    rules,
  };
}

export { resolveCcSetpoint };
