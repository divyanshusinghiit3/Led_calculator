import type { DriverCombo, DriverComboUnit, DriverGroupRequirements, DriverMasterItem } from '../types';
import { FIXED_I_TOL, MAX_DRIVERS } from '../types';
import { computeEffectiveMaxPowerW } from './driverNormalizer';

/**
 * Without physical pieces or a cut pitch, the combo engine only needs a
 * practical section grid, not one boundary per mA. Capping keeps the layout
 * search responsive for custom LEDs while still allowing fine splits.
 */
const MAX_SYNTHETIC_SECTIONS = 256;

export interface ComboPiece {
  lengthMm: number;
  partNumber: string;
  name: string;
  isCutPiece: boolean;
  cct?: string;
  /** Rated power of this physical piece (W). Used to weight the current split. */
  powerW?: number | null;
}

export interface ComboSearchInput {
  drivers: DriverMasterItem[];
  isCob?: boolean;
  isCV: boolean;
  loadCapPercent: number;
  voltageV: number;
  voltageVHi?: number;
  totalNeed_mA: number;
  totalRated_mA: number;
  fixtureLengthMm: number;
  /** Discrete board cascade (ordered). Null means a cut-to-length LED. */
  pieces: ComboPiece[] | null;
  cutPitchMm: number | null;
  batchQuantity: number;
  inStockOnly: boolean;
  baselineRatedW: number | null;
  sizeOk: (drivers: DriverMasterItem[]) => boolean;
}

interface GroupFit {
  driver: DriverMasterItem;
  ok: boolean;
  setMa: number;
  loadPercent: number;
  unverified: boolean;
  unverifiedReason: string | null;
  /** How far the setpoint is above this section's LED rated current. */
  overdrivePercent: number;
  /** How far the setpoint is above the exact section demand. */
  overshootPercent: number;
}

export interface CcSetpointResult {
  setMa: number;
  passed: boolean;
  failureReason: string | null;
  stepMa: number | null;
  unverified: boolean;
  /** Actual setpoint above the LED rated current, in percent. */
  overdrivePercent: number;
  /** Actual setpoint above (or below, if negative) the exact demand, in percent of demand. */
  overshootPercent: number;
}

/**
 * Hard ceiling for the *whole* combination setpoint above the exact fixture
 * need. A coarse driver grid can round each section up and make the total drift
 * far above the load; layouts that cannot stay inside this window are not
 * useful suggestions.
 */
export const MAX_COMBO_OVERSHOOT_MA = 100;
/** Fallback tolerance when a driver's step size is unknown or fixed. */
export const MAX_LOWER_STEP_GAP_MA = 50;
/**
 * Selection ceiling for a setpoint *above* the exact need. A driver must be
 * within 50 mA of the LED demand; a forced minimum setting may stretch to the
 * absolute 80 mA hard cap, but nothing beyond that is offered as a match.
 */
export const MAX_SETPOINT_OVERSHOOT_MA = 50;
export const MAX_SETPOINT_OVERSHOOT_HARD_MA = 80;

/**
 * How far a driver may sit *below* the exact demand when its programming grid
 * is one step coarse. A 50 mA grid may sit a full 50 mA low; a 100 mA grid must
 * stay strictly under 100 mA low, so the next lower step (100 mA) is refused
 * while a demand just 20 mA above a 100 mA step can still use that step.
 */
export function lowerStepGapMa(stepsMa: ReadonlyArray<number | null | undefined> | null | undefined): number {
  const steps = (stepsMa ?? []).filter(
    (step): step is number => typeof step === 'number' && Number.isFinite(step) && step > 0
  );
  if (steps.length === 0) return MAX_LOWER_STEP_GAP_MA;
  const step = Math.min(...steps);
  return step <= MAX_LOWER_STEP_GAP_MA ? step : step - 1e-3;
}

/** N/A means the driver has a continuous setting, not missing step data. */
function stepDataUnverified(driver: DriverMasterItem): boolean {
  const raw = String(driver.currentStepRaw ?? '').trim();
  return raw.length > 0 && !/^n\/?a$/i.test(raw);
}

/**
 * Resolve the real programmable CC setting for a demand.
 * `maxOverdrivePercent` allows the next step to sit slightly above the LED
 * section rated current; callers that want a strict check leave it at 0.
 */
export function resolveCcSetpoint(
  driver: DriverMasterItem,
  needMa: number,
  ratedMa: number,
  maxOverdrivePercent = 0,
  isCob = false
): CcSetpointResult {
  const min = driver.currentMin ?? driver.currentMax;
  const max = driver.currentMax ?? driver.currentMin;
  const percentAboveRated = (value: number) =>
    ratedMa > 0 ? (value - ratedMa) / ratedMa * 100 : 0;
  // Programming grids are decimal mA values; strip binary floating-point noise
  // so a 50 mA step is reported as 450 mA, not 449.99999999999994 mA.
  const cleanMa = (value: number) => (Number.isFinite(value) ? Number(value.toFixed(6)) : value);
  const fail = (failureReason: string, setMa = needMa, unverified = false): CcSetpointResult =>
    ({
      setMa,
      passed: false,
      failureReason,
      stepMa: null,
      unverified,
      overdrivePercent: percentAboveRated(setMa),
      overshootPercent: needMa > 0 ? (setMa - needMa) / needMa * 100 : 0,
    });
  const ratedLimit = ratedMa * (1 + Math.max(0, maxOverdrivePercent) / 100);
  // DALI COBs cannot use the wider forced-minimum allowance, even under Any control.
  const minimumLimit = isCob && controlClass(driver.controlType) === 'dali'
    ? MAX_SETPOINT_OVERSHOOT_MA : MAX_SETPOINT_OVERSHOOT_HARD_MA;
  const overshootFailure = (candidate: number, forcedMinimum: boolean): CcSetpointResult | null => {
    const overshootMa = candidate - needMa;
    if (overshootMa <= MAX_SETPOINT_OVERSHOOT_MA + 1e-9) return null;
    if (forcedMinimum && overshootMa <= minimumLimit + 1e-9) return null;
    return fail(
      `Setpoint ${cleanMa(candidate)}mA is ${cleanMa(overshootMa)}mA above need ${cleanMa(needMa)}mA (allowed +${forcedMinimum ? minimumLimit : MAX_SETPOINT_OVERSHOOT_MA}mA).`,
      candidate
    );
  };

  if (min === null || max === null) {
    return fail(`Driver ${driver.partNumber} has missing current specifications.`, needMa, true);
  }
  if (min >= max) {
    if (needMa - max > MAX_LOWER_STEP_GAP_MA + 1e-9) return fail(`Fixed setting ${max}mA is more than ${MAX_LOWER_STEP_GAP_MA} mA below need.`, max);
    const deviation = Math.abs(max - needMa) / (needMa || 1);
    if (deviation > FIXED_I_TOL + 0.0001) {
      return fail(`Fixed current ${max}mA deviates from needed ${needMa}mA by ${(deviation * 100).toFixed(1)}% (allowed: ±5%).`, max);
    }
    if (max > ratedLimit + 1e-9) {
      return fail(
        `Fixed current ${max}mA would overdrive the LED (rated limit: ${needMa}mA, allowed +${maxOverdrivePercent}%).`,
        max
      );
    }
    const overshoot = overshootFailure(max, true);
    if (overshoot) return overshoot;
    return {
      setMa: cleanMa(max),
      passed: true,
      failureReason: null,
      stepMa: null,
      unverified: false,
      overdrivePercent: percentAboveRated(max),
      overshootPercent: needMa > 0 ? (max - needMa) / needMa * 100 : 0,
    };
  }
  // A section may need less than the driver's minimum setting: the driver is
  // then programmed at its minimum, which is still at or above the need. Only
  // a need above the maximum output is impossible.
  if (needMa > max + 1e-9) {
    return fail(`Required current ${needMa}mA is above the programmable maximum ${max}mA.`);
  }

  const steps = (driver.currentStepsMa ?? []).filter((step) => Number.isFinite(step) && step > 0);
  if (steps.length === 0) {
    const setMa = Math.max(min, needMa);
    if (setMa > ratedLimit + 1e-9) {
      return fail(`Required current ${needMa}mA exceeds the LED rated limit of ${ratedMa}mA.`);
    }
    const overshoot = overshootFailure(setMa, min > needMa + 1e-9);
    if (overshoot) return overshoot;
    return {
      setMa,
      passed: true,
      failureReason: null,
      stepMa: null,
      unverified: stepDataUnverified(driver),
      overdrivePercent: percentAboveRated(setMa),
      overshootPercent: needMa > 0 ? (setMa - needMa) / needMa * 100 : 0,
    };
  }

  let lower = -Infinity;
  let upper = Infinity;
  let lowerStep: number | null = null;
  let stepMa: number | null = null;
  const consider = (candidate: number, step: number | null) => {
    if (!Number.isFinite(candidate)) return;
    if (candidate < min - 1e-9 || candidate > max + 1e-9 || candidate > ratedLimit + 1e-9) return;
    if (candidate <= needMa + 1e-9 && candidate > lower) {
      lower = candidate;
      lowerStep = step;
    }
    if (candidate >= needMa - 1e-9 && candidate < upper) {
      upper = candidate;
      stepMa = step;
    }
  };
  for (const step of steps) {
    const stepCount = Math.max(0, Math.ceil((needMa - min - 1e-9) / step));
    consider(min + stepCount * step, step);
    if (stepCount > 0) consider(min + (stepCount - 1) * step, step);
    // Some datasheets list a maximum that is not on the step lattice
    // (e.g. 800/900/1000/1050 mA for an "800-1050 mA, 100 mA" driver).
    // The stated maximum is a real setting and must stay selectable.
    consider(max, step);
  }
  const lowerGap = lowerStepGapMa(steps);
  const upperLimit = min > needMa ? minimumLimit : MAX_SETPOINT_OVERSHOOT_MA;
  const useLower = needMa - lower <= lowerGap + 1e-9 &&
    (upper - needMa > upperLimit + 1e-9 || needMa - lower <= upper - needMa + 1e-9);
  const setMa = useLower ? lower : upper;
  if (useLower) stepMa = lowerStep;
  if (stepMa === null) {
    return fail(
      `No valid programming step at or above ${needMa}mA within [${min}mA, ${max}mA] and LED rated limit ${ratedMa}mA${maxOverdrivePercent > 0 ? ` (+${maxOverdrivePercent}% allowed)` : ''}. Steps: ${steps.join('/')}mA.`
    );
  }
  const overshoot = overshootFailure(setMa, min > needMa + 1e-9);
  if (overshoot) return overshoot;
  return {
    setMa: cleanMa(setMa),
    passed: true,
    failureReason: null,
    stepMa,
    unverified: /unverified/i.test(driver.currentStepRaw ?? ''),
    overdrivePercent: percentAboveRated(setMa),
    overshootPercent: needMa > 0 ? (setMa - needMa) / needMa * 100 : 0,
  };
}

/** Voltage edge guard: warn when the LED sits within 10% of a CC driver's minimum output voltage. */
export function voltageEdgeWarning(
  driver: DriverMasterItem,
  voltageV: number
): { message: string; marginPercent: number } | null {
  if (driver.isCV) return null;
  const min = driver.voltageMin;
  if (min === null || min === undefined || !Number.isFinite(min) || voltageV <= 0) return null;
  if (voltageV < min - 1e-9) return null;
  const marginPercent = ((voltageV - min) / voltageV) * 100;
  if (marginPercent > 10 + 1e-9) return null;
  return {
    marginPercent,
    message: `${driver.partNumber} starts at ${min} V — only ${marginPercent.toFixed(1)}% voltage headroom`,
  };
}

export function canonicalControlType(controlType: string | null | undefined): string {
  const s = String(controlType || 'Non-Dim').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (s.includes('dali') && (s.includes('dt8') || s.includes('tunablewhite'))) return 'dali-dt8';
  if (s.includes('dali')) return 'dali';
  if (s.includes('casambi')) return 'casambi';
  if (s.includes('phase')) return 'phase-cut';
  if (s.includes('110v') || s.includes('010v') || s.includes('1to10') || s.includes('0to10')) return '1-10v';
  if (s.includes('non') || s.includes('nd')) return 'non-dim';
  return s || 'non-dim';
}

export function controlClass(controlType: string | null | undefined): string {
  const control = canonicalControlType(controlType);
  return control === 'dali-dt8' ? 'dali' : control;
}

type GroupElectrical = Pick<DriverGroupRequirements, 'currentNeed_mA' | 'currentRated_mA' | 'voltageV' | 'voltageVHi'>;

function voltageFits(driver: DriverMasterItem, voltageV: number, voltageVHi: number, isCV: boolean): boolean {
  if (isCV) return driver.voltageMin != null && driver.voltageMax != null
    && Math.abs(driver.voltageMin - voltageV) <= 1e-6
    && Math.abs(driver.voltageMax - voltageVHi) <= 1e-6;
  return voltageV >= (driver.voltageMin ?? 0) && voltageVHi <= (driver.voltageMax ?? 999);
}

export function fitDriverToGroup(
  driver: DriverMasterItem,
  group: GroupElectrical,
  isCV: boolean,
  loadCapPercent: number,
  maxSetpointOverdrivePercent = FIXED_I_TOL * 100,
  isCob = false
): GroupFit {
  const fail = (): GroupFit => ({
    driver, ok: false, setMa: 0, loadPercent: 0, unverified: false,
    unverifiedReason: null, overdrivePercent: 0, overshootPercent: 0,
  });
  const { voltageV, currentNeed_mA, currentRated_mA } = group;
  const voltageVHi = Math.max(voltageV, group.voltageVHi ?? voltageV);
  if (!voltageFits(driver, voltageV, voltageVHi, isCV)) return fail();

  let setMa = currentNeed_mA;
  let unverified = false;
  let overdrivePercent = 0;
  let overshootPercent = 0;
  if (isCV) {
    if (setMa > (driver.currentMax ?? 0)) return fail();
  } else {
    const setpoint = resolveCcSetpoint(
      driver,
      currentNeed_mA,
      currentRated_mA,
      maxSetpointOverdrivePercent,
      isCob
    );
    if (!setpoint.passed) return fail();
    setMa = setpoint.setMa;
    unverified = setpoint.unverified;
    overdrivePercent = setpoint.overdrivePercent;
    overshootPercent = setpoint.overshootPercent;
  }
  const pMax =
    driver.effectiveMaxPowerW ??
    computeEffectiveMaxPowerW(driver) ??
    driver.ratedPower ??
    0;
  if (pMax <= 0) return fail();
  const load = ((voltageVHi * setMa) / 1000 / pMax) * 100;
  if (load > loadCapPercent + 1e-9) return fail();
  return {
    driver,
    ok: true,
    setMa,
    loadPercent: Number(load.toFixed(1)),
    unverified,
    unverifiedReason: unverified ? 'Programming step unlisted or unverified; confirm setpoint on datasheet.' : null,
    overdrivePercent,
    overshootPercent,
  };
}

interface DriverRange {
  driver: DriverMasterItem;
  minNeed: number;
  maxNeed: number;
  fitsByCurrent: Map<string, GroupFit>;
}

/** Loose bounds used to skip impossible branches; the setpoint check still decides every fit. */
function driverRange(driver: DriverMasterItem, input: ComboSearchInput, voltageHi: number): DriverRange | null {
  if (driver.familyNumber == null || !(driver.ratedPower && driver.ratedPower > 0) || driver.isTwoChannel) return null;
  if (!voltageFits(driver, input.voltageV, voltageHi, input.isCV)) return null;
  const pMax = driver.effectiveMaxPowerW ?? computeEffectiveMaxPowerW(driver) ?? driver.ratedPower;
  if (!(pMax > 0)) return null;
  const powerLimit = (pMax * input.loadCapPercent * 10) / voltageHi;
  const min = driver.currentMin ?? driver.currentMax;
  const max = driver.currentMax ?? driver.currentMin;
  if (min == null || max == null) return null;

  // Bound the section demand, not the programmed current. A driver's
  // minimum setting can serve a smaller demand only within the upward
  // overshoot ceiling (50 mA preferred / 80 mA absolute).
  const ratedToNeed = input.totalRated_mA / input.totalNeed_mA;
  let minNeed = input.isCV
    ? 0
    : Math.max(min - MAX_SETPOINT_OVERSHOOT_HARD_MA, min / (ratedToNeed * (1 + FIXED_I_TOL)));
  let maxNeed = Math.min(max, input.isCV ? powerLimit : powerLimit + lowerStepGapMa(driver.currentStepsMa));
  if (!input.isCV && min >= max) {
    if (max > powerLimit + 1e-9) return null;
    const tolerance = FIXED_I_TOL + 0.0001;
    minNeed = max / (1 + tolerance);
    maxNeed = max / (1 - tolerance);
  }
  if (minNeed > maxNeed + 1e-9) return null;
  return { driver, minNeed, maxNeed, fitsByCurrent: new Map() };
}

interface Boundary {
  mm: number;
  need: number;
  rated: number;
}

/**
 * Build cumulative section boundaries. When physical pieces are known, the
 * current/power split follows each piece's rated power (not only its length),
 * so a mixed cascade with different W/m pieces is split correctly.
 */
function sectionBoundaries(input: ComboSearchInput): Boundary[] {
  if (input.pieces) {
    let cumulativeLength = 0;
    let cumulativePower = 0;
    const powers: number[] = [];
    const lengths: number[] = [0];
    for (const piece of input.pieces) {
      cumulativeLength += piece.lengthMm;
      cumulativePower += piece.powerW && piece.powerW > 0 ? piece.powerW : 0;
      powers.push(cumulativePower);
      lengths.push(cumulativeLength);
    }
    const hasPower = input.pieces.every((piece) => piece.powerW !== undefined && piece.powerW !== null && piece.powerW > 0);
    const weights = hasPower
      ? powers
      : lengths.slice(1).map((_, index) => lengths[index + 1]);
    const totalWeight = weights[weights.length - 1] || 1;
    return lengths.map((mm, index) => {
      const weight = index === 0 ? 0 : weights[index - 1];
      return {
        mm,
        need: index === lengths.length - 1 ? input.totalNeed_mA : input.totalNeed_mA * weight / totalWeight,
        rated: index === lengths.length - 1 ? input.totalRated_mA : input.totalRated_mA * weight / totalWeight,
      };
    });
  }

  const lengths = [0];
  const pitch = input.cutPitchMm;
  const count = pitch && pitch > 0
    ? Math.ceil(input.fixtureLengthMm / pitch)
    : Math.min(MAX_SYNTHETIC_SECTIONS, Math.max(2, Math.ceil(input.totalNeed_mA)));
  for (let i = 1; i < count; i++) {
    lengths.push(pitch && pitch > 0 ? i * pitch : (i * input.fixtureLengthMm) / count);
  }
  lengths.push(input.fixtureLengthMm);
  const length = lengths[lengths.length - 1];
  return lengths.map((mm) => ({
    mm,
    need: input.totalNeed_mA * mm / length,
    rated: input.totalRated_mA * mm / length,
  }));
}

function lowerBoundary(boundaries: Boundary[], start: number, stop: number, current: number): number {
  while (start < stop) {
    const middle = Math.floor((start + stop) / 2);
    if (boundaries[middle].need < current) start = middle + 1;
    else stop = middle;
  }
  return start;
}

interface LayoutSection {
  start: number;
  end: number;
  fit: GroupFit;
}

interface LayoutResult {
  sections: LayoutSection[];
  /** Programmed total minus exact need for the whole layout, in mA. */
  signedError: number;
  worstLoad: number;
  minLoad: number;
}

/**
 * Candidate split points for one LED section. Besides the fair-share target,
 * include both edges of every real driver step band. A section that ends just
 * above a step boundary uses the least current for that step, which lets the
 * remaining sections absorb the difference and keeps the total programmed
 * current as close as possible to the LED need.
 */
function candidateEndIndices(
  range: DriverRange,
  startCurrent: number,
  low: number,
  high: number,
  targetNeed: number,
  boundaries: Boundary[]
): number[] {
  if (low === high) return [low];
  const indices = new Set<number>();
  const addNeed = (need: number) => {
    if (!Number.isFinite(need)) return;
    const clamped = Math.max(range.minNeed, Math.min(range.maxNeed, need));
    const absolute = startCurrent + clamped;
    const atOrAbove = lowerBoundary(boundaries, low, high + 1, absolute - 1e-9);
    if (atOrAbove <= high) indices.add(atOrAbove);
    if (atOrAbove - 1 >= low) indices.add(atOrAbove - 1);
  };

  addNeed(range.minNeed);
  addNeed(range.maxNeed);
  addNeed(targetNeed);

  const driver = range.driver;
  const min = driver.currentMin ?? range.minNeed;
  const steps = [...new Set((driver.currentStepsMa ?? []).filter((step) => Number.isFinite(step) && step > 0))];
  if (!driver.isCV && steps.length > 0) {
    const smallestStep = Math.min(...steps);
    // 1 mA grids are effectively continuous: any extra rounding is at most a
    // milliamp, so spending search time on their bands only slows the finder.
    if (smallestStep > 2) {
      const gridPoints: number[] = [];
      for (const step of steps) {
        const firstK = Math.ceil((range.minNeed - min - 1e-9) / step);
        const lastK = Math.floor((range.maxNeed - min + 1e-9) / step);
        for (let k = firstK; k <= lastK; k++) {
          const setpoint = min + k * step;
          if (setpoint < range.minNeed - 1e-9 || setpoint > range.maxNeed + 1e-9) continue;
          gridPoints.push(setpoint);
        }
      }
      // Check every real step boundary without capping. Skipping step points
      // can miss the exact uneven split that minimises the total setpoint.
      const unique = [...new Set(gridPoints)].sort((a, b) => a - b);
      for (const [index, setpoint] of unique.entries()) {
        addNeed(setpoint);
        if (index > 0) {
          const midpoint = (unique[index - 1] + setpoint) / 2;
          addNeed(midpoint);
          addNeed(midpoint + 1e-6);
        }
      }
    }
  }

  return [...indices].sort((a, b) => a - b);
}

function layoutIsBetter(a: LayoutResult, b: LayoutResult | null): boolean {
  if (!b) return true;
  // The whole point of the layout search is to make the sum of the real driver
  // settings track the exact fixture current. Minimise that signed total error
  // first; section balance decides only between equally accurate totals.
  const errorA = Math.abs(a.signedError);
  const errorB = Math.abs(b.signedError);
  if (Math.abs(errorA - errorB) > 1e-8) return errorA < errorB;
  // Among equally accurate totals, avoid leaving a section under-driven:
  // first lift the weakest section, then reduce the spread.
  const minBandA = loadBandRank(a.minLoad);
  const minBandB = loadBandRank(b.minLoad);
  if (minBandA !== minBandB) return minBandA < minBandB;
  const spreadA = a.worstLoad - a.minLoad;
  const spreadB = b.worstLoad - b.minLoad;
  if (Math.abs(spreadA - spreadB) > 1e-9) return spreadA < spreadB;
  return Math.abs(a.worstLoad - 80) < Math.abs(b.worstLoad - 80);
}

function findLayout(
  ranges: DriverRange[],
  counts: number[],
  boundaries: Boundary[],
  input: ComboSearchInput,
  layoutCache: Map<string, LayoutResult | null>
): LayoutSection[] | null {
  const last = boundaries.length - 1;
  const totalCount = counts.reduce((sum, count) => sum + count, 0);
  const search = (start: number, remaining: number, prefixError: number): LayoutResult | null => {
    const key = `${start}:${counts.join(',')}:${prefixError.toFixed(9)}`;
    if (layoutCache.has(key)) return layoutCache.get(key) ?? null;

    const needLeft = boundaries[last].need - boundaries[start].need;
    const minLeft = ranges.reduce((sum, range, index) => sum + counts[index] * range.minNeed, 0);
    const maxLeft = ranges.reduce((sum, range, index) => sum + counts[index] * range.maxNeed, 0);
    if (needLeft < minLeft - 1e-9 || needLeft > maxLeft + 1e-9) {
      layoutCache.set(key, null);
      return null;
    }

    const startCurrent = boundaries[start].need;
    let best: LayoutResult | null = null;
    for (const [index, range] of ranges.entries()) {
      if (counts[index] === 0) continue;

      const min = Math.max(range.minNeed, needLeft - (maxLeft - range.maxNeed));
      const max = Math.min(range.maxNeed, needLeft - (minLeft - range.minNeed));
      if (min > max + 1e-9) continue;
      const first = lowerBoundary(boundaries, start + 1, last + 1, startCurrent + min - 1e-9);
      const stop = lowerBoundary(boundaries, first, last + 1, startCurrent + max + 1e-9);
      const low = remaining === 1 ? Math.max(first, last) : first;
      const high = Math.min(stop - 1, last - remaining + 1);
      if (low > high) continue;

      const target = needLeft * range.maxNeed / maxLeft;
      const candidates = candidateEndIndices(range, startCurrent, low, high, target, boundaries);
      if (candidates.length === 0) {
        candidates.push(low);
        if (high !== low) candidates.push(high);
      }

      const sampled = new Set(candidates);
      // Check promising step boundaries first, then every other legal cut.
      // Candidate ends are intentionally not capped: the exact uneven split
      // that cancels rounding between sections is often not the fair-share one.
      for (let pos = 0; pos < candidates.length + high - low + 1; pos++) {
        if (best && Math.abs(best.signedError) <= 1e-9) break;
        const fallback = pos >= candidates.length;
        const end = fallback ? low + pos - candidates.length : candidates[pos];
        if (fallback && sampled.has(end)) continue;
        const need = boundaries[end].need - startCurrent;
        const rated = boundaries[end].rated - boundaries[start].rated;
        const fitKey = `${need}:${rated}`;
        let fit = range.fitsByCurrent.get(fitKey);
        if (!fit) {
          fit = fitDriverToGroup(range.driver, {
            voltageV: input.voltageV,
            voltageVHi: input.voltageVHi,
            currentNeed_mA: need,
            currentRated_mA: rated,
          }, input.isCV, input.loadCapPercent, FIXED_I_TOL * 100, input.isCob);
          range.fitsByCurrent.set(fitKey, fit);
        }
        if (!fit.ok) continue;

        const nextError = prefixError + fit.setMa - need;
        if (remaining === 1 && nextError > MAX_COMBO_OVERSHOOT_MA + 1e-9) continue;
        counts[index]--;
        const suffix = remaining === 1
          ? { sections: [] as LayoutSection[], signedError: nextError, worstLoad: -Infinity, minLoad: Infinity }
          : search(end, remaining - 1, nextError);
        counts[index]++;
        if (!suffix) continue;

        const worstLoad = Math.max(fit.loadPercent, suffix.worstLoad);
        const minLoad = Math.min(fit.loadPercent, suffix.minLoad);
        const result: LayoutResult = {
          sections: [{ start, end, fit }, ...suffix.sections],
          signedError: suffix.signedError,
          worstLoad,
          minLoad,
        };
        if (layoutIsBetter(result, best)) best = result;
      }
    }

    layoutCache.set(key, best);
    return best;
  };

  const result = search(0, totalCount, 0);
  return result ? result.sections : null;
}

function buildCombo(layout: LayoutSection[], boundaries: Boundary[], input: ComboSearchInput): DriverCombo {
  const batch = Math.max(1, input.batchQuantity);
  const counts = new Map<DriverMasterItem, number>();
  for (const { fit } of layout) counts.set(fit.driver, (counts.get(fit.driver) ?? 0) + 1);
  const members = [...counts.entries()].map(([driver, count]) => ({
    driver,
    count,
    stockNeed: count * batch,
    stockAvailable: driver.availableStock ?? driver.stock,
  })).sort((a, b) => b.count - a.count || (a.driver.ratedPower ?? 0) - (b.driver.ratedPower ?? 0));

  const units: DriverComboUnit[] = layout.map(({ start, end, fit }, index) => {
    const lengthMm = Number((boundaries[end].mm - boundaries[start].mm).toFixed(6));
    const needMa = boundaries[end].need - boundaries[start].need;
    const ratedMa = boundaries[end].rated - boundaries[start].rated;
    const pieceCounts = new Map<number, number>();
    if (input.pieces) {
      for (const piece of input.pieces.slice(start, end)) {
        pieceCounts.set(piece.lengthMm, (pieceCounts.get(piece.lengthMm) ?? 0) + 1);
      }
    } else {
      pieceCounts.set(lengthMm, 1);
    }
    return {
      partNumber: fit.driver.partNumber,
      sectionLabel: `${input.pieces ? 'Group' : 'Section'} ${index + 1}`,
      sectionMm: lengthMm,
      sectionPieces: [...pieceCounts.entries()].map(([mm, count]) => ({ label: `${count}× ${mm} mm`, lengthMm: mm, count })),
      needMa,
      setMa: fit.setMa,
      ratedMa,
      loadPercent: fit.loadPercent,
      overshootPercent: needMa > 0 ? Number((((fit.setMa - needMa) / needMa) * 100).toFixed(2)) : 0,
    };
  });

  const totalNeed_mA = input.totalNeed_mA;
  const totalSet_mA = units.reduce((sum, unit) => sum + unit.setMa, 0);
  const totalRated_mA = input.totalRated_mA;
  const hasSetpointOverdrive = layout.some(({ fit }) => fit.overdrivePercent > 1e-6);
  const voltageWarnings = [...new Set(members.flatMap(({ driver }) => {
    const warning = voltageEdgeWarning(driver, input.voltageV);
    return warning ? [warning.message] : [];
  }))];

  const ratedPowerTotal_W = members.reduce((sum, { driver, count }) => sum + (driver.ratedPower ?? 0) * count, 0);
  const baseline = input.baselineRatedW;
  const savingsW = baseline === null ? null : baseline - ratedPowerTotal_W;
  const loads = units.map((unit) => unit.loadPercent);
  const worstLoadPercent = Math.max(...loads);
  const efficiencies = members.map(({ driver }) => driver.efficiency).filter((x): x is number => x !== null && x > 0);
  const unverifiedReasons = [...new Set(layout.flatMap(({ fit }) =>
    fit.unverified && fit.unverifiedReason ? [`${fit.driver.partNumber}: ${fit.unverifiedReason}`] : []
  ))];
  const family = `Family ${members[0].driver.familyNumber}`;
  const controls = [...new Set(members.map(({ driver }) => (driver.controlType || 'Non-Dim').trim()))];
  const memberText = members.map(({ driver, count }) => `${count}× ${driver.partNumber}`).join(' + ');
  return {
    id: `${members.map(({ driver, count }) => `${driver.partNumber}x${count}`).sort().join('+')}#${units.length}`,
    familyKey: family,
    familyLabel: family,
    controlType: controls.join(' / '),
    members,
    units,
    driverCount: units.length,
    distinctModels: members.length,
    ratedPowerTotal_W,
    baselineRatedW: baseline,
    savingsW,
    savingsPercent: baseline !== null && baseline > 0 && savingsW !== null ? (savingsW / baseline) * 100 : null,
    worstLoadPercent,
    loadSpreadPercent: worstLoadPercent - Math.min(...loads),
    avgEfficiency: efficiencies.length > 0 ? efficiencies.reduce((sum, efficiency) => sum + efficiency, 0) / efficiencies.length : null,
    stockOk: members.every(({ stockAvailable, stockNeed }) => stockAvailable !== null && stockAvailable >= stockNeed),
    totalNeed_mA,
    totalSet_mA,
    totalRated_mA,
    hasSetpointOverdrive,
    voltageWarnings,
    isUnverified: unverifiedReasons.length > 0,
    unverifiedReasons,
    fitSentence: `${memberText} covers ${units.length} sections with ${Number(ratedPowerTotal_W.toFixed(2))} W of combined rated power.`,
  };
}

function loadBandRank(load: number): number {
  if (load >= 60 && load <= 90) return 0;
  if (load > 40 && load <= 95) return 1;
  return 2;
}

function compareCombos(a: DriverCombo, b: DriverCombo): number {
  // Primary ordering: buildable stock, no LED overdrive, then the layout whose
  // real programming steps track the exact fixture need most closely. A
  // verified datasheet entry is not more useful than an accurate setpoint, so
  // verification, driver count and voltage-edge warnings are tiebreakers.
  return Number(b.stockOk) - Number(a.stockOk)
    || Math.round(Math.abs(a.totalSet_mA - a.totalNeed_mA) * 1e6)
      - Math.round(Math.abs(b.totalSet_mA - b.totalNeed_mA) * 1e6)
    || Number(Boolean(a.hasSetpointOverdrive)) - Number(Boolean(b.hasSetpointOverdrive))
    || Number(Boolean(a.isUnverified)) - Number(Boolean(b.isUnverified))
    || a.driverCount - b.driverCount
    || (a.voltageWarnings?.length ?? 0) - (b.voltageWarnings?.length ?? 0)
    || loadBandRank(a.worstLoadPercent) - loadBandRank(b.worstLoadPercent)
    || a.ratedPowerTotal_W - b.ratedPowerTotal_W
    || Math.abs(a.worstLoadPercent - 80) - Math.abs(b.worstLoadPercent - 80)
    || a.loadSpreadPercent - b.loadSpreadPercent
    || a.distinctModels - b.distinctModels
    || (b.avgEfficiency ?? 0) - (a.avgEfficiency ?? 0);
}

/**
 * Return the best section layout for each compatible same-family model mix.
 * Layouts may split the fixture unevenly: the search minimises the sum of real
 * driver setpoints first, then prefers healthier section loads.
 */
export function findFamilyCombos(input: ComboSearchInput): DriverCombo[] {
  if (!(input.fixtureLengthMm > 0 && input.totalNeed_mA > 0 && input.voltageV > 0)) return [];
  const families = new Map<string, DriverRange[]>();
  const voltageHi = Math.max(input.voltageV, input.voltageVHi ?? input.voltageV);
  for (const driver of input.drivers) {
    const range = driverRange(driver, input, voltageHi);
    if (!range) continue;
    const key = `${driver.familyNumber}:${controlClass(driver.controlType)}`;
    const family = families.get(key);
    if (family) family.push(range);
    else families.set(key, [range]);
  }
  if (!families.size) return [];
  const maximumCurrent = Math.max(...[...families.values()].flat().map((range) => range.maxNeed));
  if (input.totalNeed_mA > maximumCurrent * MAX_DRIVERS + 1e-9) return [];

  const boundaries = sectionBoundaries(input);
  const maxCount = Math.min(MAX_DRIVERS, boundaries.length - 1);
  const results: DriverCombo[] = [];
  const batch = Math.max(1, input.batchQuantity);
  for (const ranges of families.values()) {
    const counts = ranges.map(() => 0);
    const layoutCache = new Map<string, LayoutResult | null>();
    const drivers: DriverMasterItem[] = [];
    const visit = (first: number, minNeed: number, maxNeed: number) => {
      if (minNeed > input.totalNeed_mA + 1e-9) return;
      if (drivers.length >= 2 && maxNeed + 1e-9 >= input.totalNeed_mA && input.sizeOk(drivers)) {
        const layout = findLayout(ranges, counts, boundaries, input, layoutCache);
        if (layout) results.push(buildCombo(layout, boundaries, input));
      }
      if (drivers.length >= maxCount) return;
      for (let index = first; index < ranges.length; index++) {
        const range = ranges[index];
        const stock = range.driver.availableStock ?? range.driver.stock;
        if (input.inStockOnly && (stock ?? 0) < (counts[index] + 1) * batch) continue;
        counts[index]++;
        drivers.push(range.driver);
        visit(index, minNeed + range.minNeed, maxNeed + range.maxNeed);
        drivers.pop();
        counts[index]--;
      }
    };
    visit(0, 0, 0);
  }
  return results.sort(compareCombos);
}


